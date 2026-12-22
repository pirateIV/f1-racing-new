import { SECTORS, clamp, sectorIndex } from './track.js';
import {
  defaultFocalForAspect,
  findBestPhotoCamera,
  formatTime,
  renderRaceScene,
} from './race.js';

const $ = (id) => document.getElementById(id);
const F_STOPS = [1.4, 2, 2.8, 4, 5.6, 8, 11, 16];
const SHUTTER_SPEEDS = [30, 48, 80, 125, 250, 500, 1000, 2000];
const GALLERY_KEY = 'apex.gallery';
const GALLERY_MAX = 8;

const GRADE_FILTERS = {
  standard: 'none',
  noir: 'grayscale(1) contrast(1.18) brightness(0.96)',
  warm: 'sepia(0.28) saturate(1.22) contrast(1.06)',
  cool: 'hue-rotate(14deg) saturate(1.18) contrast(1.08) brightness(0.97)',
};

const CROP_RATIOS = {
  free: null,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
};

function loadGallery() {
  try {
    const raw = JSON.parse(localStorage.getItem(GALLERY_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveGallery(items) {
  try {
    localStorage.setItem(GALLERY_KEY, JSON.stringify(items.slice(0, GALLERY_MAX)));
  } catch { }
}

export class PhotoMode {
  constructor(engine, canvas, onExit, notify) {
    this.engine = engine;
    this.canvas = canvas;
    this.exit = onExit;
    this.notify = notify;
    this.active = false;
    this.pointers = new Map();
    this.rafId = 0;
    this.crop = 'free';
    this.grade = 'standard';

    $('closePhoto').onclick = () => this.leave();
    $('resetPhoto').onclick = () => this.reset();
    $('savePhoto').onclick = () => this.save();

    const cropSelect = $('photoCrop');
    if (cropSelect) {
      cropSelect.onchange = () => {
        this.crop = cropSelect.value;
        this.updateCropFrame();
      };
    }
    const gradeSelect = $('photoGrade');
    if (gradeSelect) {
      gradeSelect.onchange = () => {
        this.grade = gradeSelect.value;
        this.canvas.style.filter = GRADE_FILTERS[this.grade] || 'none';
      };
    }
    const galleryBtn = $('toggleGallery');
    if (galleryBtn) {
      galleryBtn.onclick = () => {
        const panel = $('photoGallery');
        if (!panel) return;
        panel.hidden = !panel.hidden;
        if (!panel.hidden) this.renderGallery();
      };
    }
    const closeGalleryBtn = $('closeGallery');
    if (closeGalleryBtn) {
      closeGalleryBtn.onclick = () => {
        const panel = $('photoGallery');
        if (panel) panel.hidden = true;
      };
    }

    for (const input of document.querySelectorAll('.photoKnobs input')) {
      input.oninput = () => this.settings();
    }

    const onMove = (e) => {
      if (!this.active || !this.pointers.has(e.pointerId)) return;
      const prev = this.pointers.get(e.pointerId);
      if (this.pointers.size === 1) {
        this.lens.yaw -= ((e.clientX - prev.x) / innerWidth) * Math.PI * 2;
        this.lens.pitch = clamp(this.lens.pitch + ((e.clientY - prev.y) / innerHeight) * 1.62, -0.041, 1.43);
      }
      prev.x = e.clientX;
      prev.y = e.clientY;
      if (this.pointers.size === 2) {
        $('focal').value = (this.pinchFocal * this.gap()) / this.pinchGap;
        this.settings();
      } else {
        this.invalidate();
      }
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (!this.active || e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        this.pinchGap = Math.max(1, this.gap());
        this.pinchFocal = this.lens.focal;
      }
    });
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('lostpointercapture', (e) => this.pointers.delete(e.pointerId));
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.active) return;
        e.preventDefault();
        $('focal').value = this.lens.focal - Math.sign(e.deltaY) * Math.max(1, Math.abs(e.deltaY) * 0.027);
        this.settings();
      },
      { passive: false }
    );
  }

  gap() {
    const [a, b] = this.pointers.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  open(race, intro = 0, outro = 0) {
    this.active = true;
    this.engine.still = true;
    this.race = race;
    this.intro = intro;
    this.outro = outro;
    this.pointers.clear();

    document.body.classList.add('photographing');
    $('photo').hidden = false;
    const sector = SECTORS[sectorIndex(Math.max(0, race.cars[0].d))].name;
    $('photoStamp').textContent = `${sector}  /  ${formatTime(race.time)}`;

    this.reset();
    this.draw();
    this.updateCropFrame();
    this.canvas.style.filter = GRADE_FILTERS[this.grade] || 'none';
    const panel = $('photoGallery');
    if (panel) panel.hidden = true;
    $('closePhoto').focus({ preventScroll: true });
    $('closePhoto').blur();
  }

  updateCropFrame() {
    const frame = $('cropFrame');
    if (!frame) return;
    const ratio = CROP_RATIOS[this.crop];
    if (!ratio) {
      frame.hidden = true;
      return;
    }
    const vw = innerWidth;
    const vh = innerHeight;
    let fw = vw * 0.88;
    let fh = fw / ratio;
    if (fh > vh * 0.72) {
      fh = vh * 0.72;
      fw = fh * ratio;
    }
    frame.hidden = false;
    frame.style.width = `${Math.round(fw)}px`;
    frame.style.height = `${Math.round(fh)}px`;
  }

  renderGallery() {
    const list = $('galleryGrid');
    if (!list) return;
    const items = loadGallery();
    list.innerHTML = '';
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'galleryEmpty';
      empty.textContent = 'Saved shots appear here.';
      list.appendChild(empty);
      return;
    }
    items.forEach((item, idx) => {
      const card = document.createElement('div');
      card.className = 'galleryItem';
      const img = document.createElement('img');
      img.src = item.thumb;
      img.alt = item.label || 'Saved APEX photo';
      const meta = document.createElement('div');
      meta.className = 'galleryMeta';
      const label = document.createElement('span');
      label.textContent = item.label || '';
      const actions = document.createElement('div');
      const dl = document.createElement('button');
      dl.type = 'button';
      dl.textContent = 'Save';
      dl.onclick = () => {
        const a = document.createElement('a');
        a.href = item.thumb;
        a.download = `${item.file || 'APEX-shot'}.jpg`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      };
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = '×';
      del.setAttribute('aria-label', 'Delete photo');
      del.onclick = () => {
        const next = loadGallery().filter((_, i) => i !== idx);
        saveGallery(next);
        this.renderGallery();
      };
      actions.append(dl, del);
      meta.append(label, actions);
      card.append(img, meta);
      list.appendChild(card);
    });
  }

  reset() {
    this.lens = findBestPhotoCamera(this.race, this.intro, this.outro);
    $('focal').value = defaultFocalForAspect(innerWidth / Math.max(innerHeight, 1));
    $('fStop').value = 2;
    $('shutter').value = 2;
    $('ev').value = 0;
    this.settings();
  }

  settings() {
    const val = (id) => $(id).valueAsNumber;
    const syncKnob = (id, outputId, text) => {
      const el = $(id);
      el.style.setProperty('--level', ((el.valueAsNumber - el.min) / (el.max - el.min)) * 100 + '%');
      el.setAttribute('aria-valuetext', text);
      $(outputId).value = text;
    };

    const lens = this.lens;
    lens.focal = val('focal');
    lens.fStop = F_STOPS[val('fStop')];
    lens.shutter = SHUTTER_SPEEDS[val('shutter')];
    lens.exposure = val('ev');

    syncKnob('focal', 'lensText', `${lens.focal} mm`);
    syncKnob('fStop', 'fStopText', `ƒ/${lens.fStop}`);
    syncKnob('shutter', 'shutterText', `1/${lens.shutter}`);
    syncKnob('ev', 'evText', (lens.exposure > 0 ? '+' : '') + lens.exposure.toFixed(1));
    this.invalidate();
  }

  invalidate() {
    if (!this.rafId) {
      this.rafId = requestAnimationFrame(() => {
        this.rafId = 0;
        if (this.active) this.draw();
      });
    }
  }

  key(e) {
    const code = e.code;
    if (code === 'Escape' || code === 'KeyV') {
      e.preventDefault();
      if (!e.repeat) this.leave();
      return;
    }
    if (code === 'KeyR') {
      this.reset();
      return;
    }
    if (!(e.target instanceof HTMLInputElement)) {
      if (code === 'ArrowLeft' || code === 'ArrowRight') {
        this.lens.yaw += (code === 'ArrowLeft' ? 1 : -1) * 0.074;
      } else if (code === 'ArrowUp' || code === 'ArrowDown') {
        this.lens.pitch = clamp(this.lens.pitch + (code === 'ArrowUp' ? 1 : -1) * 0.041, -0.041, 1.43);
      } else {
        return;
      }
      e.preventDefault();
      this.invalidate();
    }
  }

  draw() {
    renderRaceScene(this.engine, this.race, 0, this.lens, this.intro, this.outro);
  }

  save() {
    const engine = this.engine;
    const canvas = this.canvas;
    const { w, h, scale } = engine;
    const prevSamples = engine.hdr.samples;
    const vw = innerWidth;
    const vh = innerHeight;
    const isTouch = matchMedia('(hover:none)').matches;
    const maxDim = Math.min(isTouch ? 2160 : 3840, engine.renderer.capabilities.maxTextureSize);
    const hiScale = Math.min(maxDim / Math.max(vw, vh), Math.sqrt((isTouch ? 321e4 : 83e5) / (vw * vh)));
    const filename = `APEX-${formatTime(this.race.time).replace(/[:.]/g, '-')}.png`;
    const btn = $('savePhoto');
    btn.disabled = true;

    const downloadBlob = (blob) => {
      btn.disabled = false;
      if (!blob) {
        this.notify('Image unavailable. Try again at a smaller size.');
        return;
      }
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 45000);
    };

    try {
      engine.size(vw, vh, hiScale, isTouch ? 0 : 2);
      this.draw();

      const ratio = CROP_RATIOS[this.crop];
      const filter = GRADE_FILTERS[this.grade] || 'none';
      const sw = canvas.width;
      const sh = canvas.height;
      let sx = 0;
      let sy = 0;
      let cw = sw;
      let ch = sh;
      if (ratio) {
        if (sw / sh > ratio) {
          cw = Math.round(sh * ratio);
          sx = Math.round((sw - cw) / 2);
        } else {
          ch = Math.round(sw / ratio);
          sy = Math.round((sh - ch) / 2);
        }
      }

      const out = document.createElement('canvas');
      out.width = cw;
      out.height = ch;
      const ctx = out.getContext('2d');
      ctx.filter = filter;
      ctx.drawImage(canvas, sx, sy, cw, ch, 0, 0, cw, ch);

      // Save compact JPEG thumbnail in local gallery
      const tw = 480;
      const th = Math.round((tw * ch) / Math.max(1, cw));
      const thumbCanvas = document.createElement('canvas');
      thumbCanvas.width = tw;
      thumbCanvas.height = th;
      thumbCanvas.getContext('2d').drawImage(out, 0, 0, tw, th);
      const thumb = thumbCanvas.toDataURL('image/jpeg', 0.8);
      const sector = SECTORS[sectorIndex(Math.max(0, this.race.cars[0].d))].name;
      const next = [
        { thumb, label: `${sector} · ${formatTime(this.race.time, 1)}`, file: filename.replace(/\.png$/, '') },
        ...loadGallery(),
      ].slice(0, GALLERY_MAX);
      saveGallery(next);
      if (!$('photoGallery')?.hidden) this.renderGallery();

      out.toBlob(downloadBlob, 'image/png');
      const flash = $('flash');
      flash.classList.remove('expose');
      flash.offsetWidth;
      flash.classList.add('expose');
    } catch {
      downloadBlob(null);
    } finally {
      engine.size(w, h, scale, prevSamples);
      this.draw();
    }
  }

  leave() {
    if (!this.active) return;
    this.active = false;
    this.pointers.clear();
    if ($('photo').contains(document.activeElement)) document.activeElement.blur();
    this.engine.still = false;
    this.canvas.style.filter = '';
    const frame = $('cropFrame');
    if (frame) frame.hidden = true;
    const panel = $('photoGallery');
    if (panel) panel.hidden = true;

    const pu = this.engine.post.uniforms;
    pu.exposure.value = 0.71;
    pu.lens.value.set(50, 0);
    pu.grain.value = 0.023;

    document.body.classList.remove('photographing');
    $('photo').hidden = true;
    this.race = null;
    this.exit();
  }
}