import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
} from 'three';
import { MeshoptDecoder } from 'meshoptimizer';
import { CAR_FRAG, CAR_VERT } from './shaders.js';
import { vec3 } from './track.js';
import { APX07_BASE64 } from './data/apx07.js';
import EMBEDDED_FIELD_NUMBERS from './data/field.json';

const CAR_MATERIALS = {
  Rosso: [16724236, 0.19, 0.29, 0, 0.94, 1],
  Flare: [16736809, 0.24, 0.29, 0, 0.8, 0.74],
  Oxblood: [9969931, 0.25, 0.38, 0, 0.68, 0.69],
  Carbon: [2237740, 0.42, 0.46, 0, 0.23],
  Graphite: [1514016, 0.29, 0.57, 0, 0.37],
  Occlusion: [460810, 0.62, 0.05],
  Titanium: [9738400, 0.32, 0.86],
  Machined: [14673135, 0.18, 0.84],
  Magnesium: [11240531, 0.28, 0.84],
  Slick: [2368810, 0.61, 0.035],
  Sidewall: [1645088, 0.5, 0.055],
  Graining: [1579292, 0.64, 0.04],
  Ice: [16776697, 0.31, 0.17, 0.029, 0.46],
  Ink: [14539215, 0.58, 0.02, 0.025],
  Soft: [16724753, 0.42, 0.11, 0.036],
  'Rain LEDs': [16720388, 0.24, 0.23, 1],
  Beacon: [16772107, 0.23, 0.13, 0.041, 0.49],
  Iridium: [16421152, 0.113, 0.78, 0, 1],
  Midnight: [1123138, 0.21, 0.55, 0, 0.9],
};

function decodeBase64Bytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function loadCarModel(binUrl, fieldJsonUrl) {
  await MeshoptDecoder.ready;

  let bytes;
  let numbers;
  if (binUrl && fieldJsonUrl) {
    const [binBuffer, jsonData] = await Promise.all([
      fetch(binUrl, { credentials: 'same-origin' }).then((res) => {
        if (!res.ok) throw new Error(`Failed to load car model (${res.status})`);
        return res.arrayBuffer();
      }),
      fetch(fieldJsonUrl, { credentials: 'same-origin' }).then((res) => {
        if (!res.ok) throw new Error(`Failed to load decal data (${res.status})`);
        return res.json();
      }),
    ]);
    bytes = new Uint8Array(binBuffer);
    numbers = jsonData;
  } else {
    bytes = decodeBase64Bytes(APX07_BASE64);
    numbers = EMBEDDED_FIELD_NUMBERS;
  }

  let offset = bytes.indexOf(10) + 1;
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(0, offset - 1)));

  const palette = header.materials.map((name) => {
    const [hex, roughness, metalness, emissive = 0, coat = 0, paintMask = 0] =
      CAR_MATERIALS[name] || CAR_MATERIALS.Carbon;
    return [...new Color(hex).toArray(), roughness, metalness, emissive, coat, paintMask];
  });

  const lods = [[], [], []];

  for (const part of header.parts) {
    const { count, ni, origin, lod, name, vlen, ilen } = part;

    const vertexBytes = new Uint8Array(count * 12);
    const view = new DataView(vertexBytes.buffer);
    MeshoptDecoder.decodeVertexBuffer(vertexBytes, count, 12, bytes.subarray(offset, offset + vlen));
    offset += vlen;

    const indices = new Uint32Array(ni);
    MeshoptDecoder.decodeIndexBuffer(
      new Uint8Array(indices.buffer),
      ni,
      4,
      bytes.subarray(offset, offset + ilen)
    );
    offset += ilen;

    const geometry = new BufferGeometry();
    const positions = new Float32Array(count * 3);
    const normals = new Int8Array(count * 3);
    const materialData = new Float32Array(count * 9);
    const decalMask = new Uint8Array(count);

    for (let i = 0; i < count; i++) {
      const byteOffset = i * 12;
      for (let axis = 0; axis < 3; axis++) {
        positions[3 * i + axis] = view.getInt16(byteOffset + 2 * axis, true) * 1e-4;
        normals[3 * i + axis] = view.getInt8(byteOffset + 6 + axis);
      }
      materialData.set(palette[vertexBytes[byteOffset + 9]], i * 9);
      materialData[i * 9 + 8] = vertexBytes[byteOffset + 10] / 255;
      decalMask[i] = vertexBytes[byteOffset + 11];
    }

    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new BufferAttribute(normals, 3, true));

    const interleaved = new InterleavedBuffer(materialData, 9);
    geometry.setAttribute('occlusion', new InterleavedBufferAttribute(interleaved, 1, 8));
    geometry.setAttribute('lacquer', new InterleavedBufferAttribute(interleaved, 4, 0));
    geometry.setAttribute('properties', new InterleavedBufferAttribute(interleaved, 4, 4));
    geometry.setIndex(new BufferAttribute(count < 65536 ? new Uint16Array(indices) : indices, 1));
    geometry.computeBoundingSphere();

    let plain = geometry;
    if (name === 'Body') {
      const plainIndices = [];
      for (let i = 0; i < indices.length; i += 3) {
        if (!decalMask[indices[i]] && !decalMask[indices[i + 1]] && !decalMask[indices[i + 2]]) {
          plainIndices.push(indices[i], indices[i + 1], indices[i + 2]);
        }
      }
      plain = new BufferGeometry();
      for (const attr of Object.keys(geometry.attributes)) {
        plain.setAttribute(attr, geometry.getAttribute(attr));
      }
      plain.setIndex(plainIndices);
      plain.boundingSphere = geometry.boundingSphere;
    }

    lods[lod].push({ geom: geometry, plain, origin, name });
  }

  lods.numbers = numbers;
  return lods;
}

export const CAR_NUMBERS = ['07', '12', '23', '36', '44', '81'];

export class CarMesh {
  constructor(modelLods, scene, sharedUniforms, paintColor, carIndex) {
    this.modelLods = modelLods;
    this.carIndex = carIndex;
    this.root = new Group();
    this.bodyMeshes = [];
    this.decalCache = new Map();
    this.uniforms = {
      ...sharedUniforms,
      uPaint: { value: new Color(paintColor) },
      uSpeed: { value: 0 },
      uRoll: { value: 0 },
      uSteer: { value: 0 },
    };

    this.lods = modelLods.map((parts) => {
      const group = new Group();
      for (const { geom, plain, origin, name } of parts) {
        const wheelType = name === 'Body' ? 0 : origin[2] < 0 ? 1 : 2;
        const material = new ShaderMaterial({
          vertexShader: CAR_VERT,
          fragmentShader: CAR_FRAG,
          side: 2,
          uniforms: {
            ...this.uniforms,
            uWheel: { value: wheelType },
          },
        });
        const mesh = new Mesh(carIndex ? plain : geom, material);
        mesh.position.fromArray(origin);
        mesh.name = name;
        if (name === 'Body') {
          this.bodyMeshes.push({ mesh, geom, plain });
        }
        group.add(mesh);
      }
      this.root.add(group);
      return group;
    });

    this.decals = null;
    this.setNumber(CAR_NUMBERS[carIndex] || '07');
    scene.add(this.root);
  }

  setPaint(colorHex) {
    this.uniforms.uPaint.value.set(colorHex);
  }

  setNumber(numberKey) {
    const key = CAR_NUMBERS.includes(numberKey) ? numberKey : '07';
    const isBakedZeroSeven = key === '07';

    for (const { mesh, geom, plain } of this.bodyMeshes) {
      mesh.geometry = isBakedZeroSeven ? geom : plain;
    }

    if (this.decals) {
      this.root.remove(this.decals);
      this.decals = null;
    }

    if (!isBakedZeroSeven && this.modelLods.numbers?.[key]) {
      if (!this.decalCache.has(key)) {
        const [rawVerts, rawIndices] = this.modelLods.numbers[key];
        const decalGeom = new BufferGeometry();
        decalGeom.setAttribute('position', new Float32BufferAttribute(rawVerts.map((v) => v * 1e-4), 3));
        decalGeom.setIndex(rawIndices);
        const decalMesh = new Mesh(decalGeom, new MeshBasicMaterial({ color: 16644330, side: 2 }));
        decalMesh.name = `Car number ${key}`;
        this.decalCache.set(key, decalMesh);
      }
      this.decals = this.decalCache.get(key);
      this.root.add(this.decals);
    }
  }

  place(frame, laneOffset, speed, steer = 0, tilt = 0, heading = 0, spin = frame.d) {
    this.root.position.copy(frame.at(laneOffset, 0.009));
    this.root.quaternion.copy(frame.q);
    this.root.rotateY(-heading);
    this.root.rotateZ(tilt);

    this.uniforms.uRoll.value = (-spin / 0.362) % (Math.PI * 2);
    this.uniforms.uSteer.value = steer;
    this.uniforms.uSpeed.value = speed;

    this.dir = vec3(0, 0, -1).applyQuaternion(this.root.quaternion);
    this.f = frame;
    this.x = laneOffset;
    this.spin = spin;
  }

  choose(camera, forceHigh = false, reflectionPass = false) {
    const distance = this.root.position.distanceTo(camera.position);
    this.root.visible = distance < 300;
    if (this.decals) {
      this.decals.visible = !reflectionPass && distance < 65;
    }

    const lodIndex = reflectionPass
      ? distance < 17 ? 1 : 2
      : distance < (forceHigh ? 45 : 12)
        ? 0
        : distance < (forceHigh ? 97 : 36)
          ? 1
          : 2;

    this.lods.forEach((group, i) => {
      group.visible = i === lodIndex;
    });
  }
}

export class GhostCarMesh {
  constructor(modelLods, scene) {
    this.root = new Group();
    this.root.visible = false;
    const mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: 2,
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vNormal = normalize(mat3(modelMatrix) * normal);
          vView = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.2);
          float alpha = 0.14 + 0.55 * fresnel;
          vec3 col = mix(vec3(0.18, 0.78, 1.0), vec3(0.82, 0.96, 1.0), fresnel);
          gl_FragColor = vec4(col * 1.4, alpha);
        }
      `,
    });

    const parts = modelLods[1] || modelLods[2] || modelLods[0];
    for (const { plain, origin } of parts) {
      const mesh = new Mesh(plain, mat);
      mesh.position.fromArray(origin);
      this.root.add(mesh);
    }
    scene.add(this.root);
  }

  place(frame, laneOffset, tilt = 0, heading = 0) {
    this.root.visible = true;
    this.root.position.copy(frame.at(laneOffset, 0.02));
    this.root.quaternion.copy(frame.q);
    this.root.rotateY(-heading);
    this.root.rotateZ(tilt);
  }

  hide() {
    this.root.visible = false;
  }
}