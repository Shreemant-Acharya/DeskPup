'use strict';

((root) => {
  const MAX_BYTES = 16 * 1024 * 1024;
  const MAX_SIDE = 8192;
  const MAX_PIXELS = 20_000_000;
  const HISTORY_BYTES = 64 * 1024 * 1024;
  const FORMATS = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp' };
  const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  const radians = Math.PI / 180;
  const measuredPoint = point => [point?.x, point?.y].every(Number.isFinite);

  class ReferenceImageError extends Error {
    constructor(message) {
      super(message);
      this.name = 'ReferenceImageError';
    }
  }

  function fail(message) {
    throw new ReferenceImageError(message);
  }

  function pngSize(view, tag) {
    if (view.byteLength < 33 || view.getUint32(8) !== 13 || tag(12) !== 'IHDR') return null;
    for (let at = 8; at + 12 <= view.byteLength;) {
      const size = view.getUint32(at);
      if (size > view.byteLength - at - 12) return null;
      const name = tag(at + 4);
      if (name === 'acTL') fail('Choose a still PNG rather than an animated image.');
      if (name === 'IEND') return [view.getUint32(16), view.getUint32(20)];
      at += size + 12;
    }
    return null;
  }

  function jpegSize(view) {
    for (let at = 2; at + 4 <= view.byteLength;) {
      if (view.getUint8(at++) !== 0xff) return null;
      while (at < view.byteLength && view.getUint8(at) === 0xff) at++;
      if (at + 3 > view.byteLength) return null;
      const marker = view.getUint8(at++);
      if (marker === 0xd9 || marker === 0xda) return null;
      const size = view.getUint16(at);
      if (size < 2 || size > view.byteLength - at) return null;
      if (SOF_MARKERS.has(marker)) return size < 8 ? null : [view.getUint16(at + 5), view.getUint16(at + 3)];
      at += size;
    }
    return null;
  }

  function webpSize(view, tag) {
    const limit = view.getUint32(4, true) + 8;
    if (limit > view.byteLength) return null;
    let canvas, frame;
    const u24 = at => view.getUint8(at) + view.getUint8(at + 1) * 256 + view.getUint8(at + 2) * 65536;
    for (let at = 12; at + 8 <= limit;) {
      const name = tag(at), size = view.getUint32(at + 4, true), start = at + 8;
      if (size > limit - start) return null;
      if (name === 'ANIM' || name === 'ANMF') fail('Choose a still WebP rather than an animated image.');
      if (name === 'VP8X' && size >= 10) {
        if (view.getUint8(start) & 2) fail('Choose a still WebP rather than an animated image.');
        canvas = [1 + u24(start + 4), 1 + u24(start + 7)];
      }
      if (name === 'VP8L' && size >= 5 && view.getUint8(start) === 0x2f) {
        const dimensions = view.getUint32(start + 1, true);
        frame = [1 + (dimensions & 0x3fff), 1 + ((dimensions >>> 14) & 0x3fff)];
      }
      if (name === 'VP8 ' && size >= 10 && u24(start + 3) === 0x2a019d) {
        frame = [view.getUint16(start + 6, true) & 0x3fff, view.getUint16(start + 8, true) & 0x3fff];
      }
      at = start + size + (size % 2);
    }
    return frame && (!canvas || canvas[0] === frame[0] && canvas[1] === frame[1]) ? frame : null;
  }

  function inspectImage(bytes, name = '') {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) fail('The image file is empty.');
    if (bytes.length > MAX_BYTES) fail('The image exceeds 16 MB. Export a smaller copy and try again.');
    if (bytes.length < 12) fail('The image file is truncated. Open or export it again.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tag = at => String.fromCharCode(...bytes.subarray(at, at + 4));
    let mime, size;
    if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
      mime = FORMATS.png;
      size = pngSize(view, tag);
    } else if (view.getUint16(0) === 0xffd8) {
      mime = FORMATS.jpg;
      size = jpegSize(view);
    } else if (tag(0) === 'RIFF' && tag(8) === 'WEBP') {
      mime = FORMATS.webp;
      size = webpSize(view, tag);
    } else if (view.getUint16(0) === 0x424d) {
      mime = FORMATS.bmp;
      if (bytes.length >= 26) {
        const dib = view.getUint32(14, true);
        if (dib === 12) size = [view.getUint16(18, true), view.getUint16(20, true)];
        if (dib >= 40 && dib <= bytes.length - 14) size = [view.getInt32(18, true), Math.abs(view.getInt32(22, true))];
      }
    } else fail('Choose a PNG, JPEG, WebP, or BMP image.');
    const extension = typeof name === 'string' ? /\.([^.]+)$/.exec(name.toLowerCase())?.[1] : null;
    if (extension && FORMATS[extension] !== mime) fail('The file type and extension do not match. Export the image as PNG, JPEG, WebP, or BMP.');
    if (!size || !size.every(value => value > 0)) fail('The image has invalid dimensions or a damaged header. Try exporting it again.');
    if (size.some(value => value > MAX_SIDE) || size[0] * size[1] > MAX_PIXELS) {
      fail('The image is too large to trace. Use at most 8192 pixels per side and 20 megapixels.');
    }
    const [width, height] = size;
    return { mime, width, height };
  }

  function verifyDecodedSize(info, width, height) {
    const matches = info.width === width && info.height === height;
    const rotatedJpeg = info.mime === FORMATS.jpeg && info.width === height && info.height === width;
    if (!matches && !rotatedJpeg) fail('The decoded image size does not match its header. Try exporting a PNG copy.');
  }

  const normalizeAngle = angle => ((angle % 360) + 360) % 360;

  function pixelToWorld(ref, pixel) {
    const angle = ref.rotation * radians, cos = Math.cos(angle), sin = Math.sin(angle);
    return {
      x: ref.x + ref.scale * (cos * pixel.x + sin * pixel.y),
      y: ref.y + ref.scale * (sin * pixel.x - cos * pixel.y),
    };
  }

  function worldToPixel(ref, world) {
    const angle = ref.rotation * radians, cos = Math.cos(angle), sin = Math.sin(angle);
    const x = (world.x - ref.x) / ref.scale, y = (world.y - ref.y) / ref.scale;
    return { x: cos * x + sin * y, y: sin * x - cos * y };
  }

  function referenceCorners(ref) {
    return [{ x: 0, y: 0 }, { x: ref.width, y: 0 }, { x: ref.width, y: ref.height }, { x: 0, y: ref.height }]
      .map(pixel => pixelToWorld(ref, pixel));
  }

  function referenceBounds(ref) {
    const corners = referenceCorners(ref);
    return { minX: Math.min(...corners.map(p => p.x)), minY: Math.min(...corners.map(p => p.y)),
      maxX: Math.max(...corners.map(p => p.x)), maxY: Math.max(...corners.map(p => p.y)) };
  }

  function insideImage(ref, point) {
    return measuredPoint(point) && point.x >= -1e-6 && point.y >= -1e-6 &&
      point.x <= ref.width + 1e-6 && point.y <= ref.height + 1e-6;
  }

  function imageDistance(ref, first, second) {
    if (![first, second].every(point => insideImage(ref, point))) fail('Choose two points inside the reference image.');
    const pixels = Math.hypot(second.x - first.x, second.y - first.y);
    if (pixels <= 1e-6) fail('Choose two distinct points on the image.');
    return pixels;
  }

  function place(ref, x, y) {
    if (![x, y].every(value => Number.isFinite(value) && Math.abs(value) <= 1e12)) fail('Enter a finite reference position.');
    return { ...ref, x, y };
  }

  function anchorTransform(ref, changes, pixel) {
    const anchor = pixelToWorld(ref, pixel);
    const next = { ...ref, ...changes };
    const displaced = pixelToWorld({ ...next, x: 0, y: 0 }, pixel);
    return place(next, anchor.x - displaced.x, anchor.y - displaced.y);
  }

  function calibrateReference(ref, first, second, millimetres) {
    const scale = millimetres / imageDistance(ref, first, second);
    if (!Number.isFinite(scale) || scale < 1e-7 || scale > 1e7) fail('Enter a positive measured distance within the supported scale range.');
    return anchorTransform(ref, { scale, locked: true, calibration: { first: { ...first }, second: { ...second }, millimetres } }, first);
  }

  function rotateReference(ref, rotation, pivot = { x: ref.width / 2, y: ref.height / 2 }) {
    if (!Number.isFinite(rotation)) fail('Enter a finite rotation in degrees.');
    return anchorTransform(ref, { rotation: normalizeAngle(rotation) }, pivot);
  }

  function alignReference(ref, first, second, axis) {
    imageDistance(ref, first, second);
    if (!['horizontal', 'vertical'].includes(axis)) fail('Choose a horizontal or vertical alignment.');
    const a = pixelToWorld(ref, first), b = pixelToWorld(ref, second);
    const angle = Math.atan2(b.y - a.y, b.x - a.x) / radians;
    const target = axis === 'horizontal' ? 0 : 90;
    const delta = normalizeAngle(target - angle + 90) % 180 - 90;
    return rotateReference(ref, ref.rotation + delta, first);
  }

  function verifyReference(ref, first, second, expectedMm) {
    if (!ref.calibration) fail('Calibrate the reference before verifying a measurement.');
    if (!Number.isFinite(expectedMm) || expectedMm <= 0) fail('Enter a positive known distance.');
    const measuredMm = imageDistance(ref, first, second) * ref.scale;
    const discrepancyMm = Math.abs(expectedMm - measuredMm);
    return { measuredMm, expectedMm, discrepancyMm, inconsistent: discrepancyMm > Math.max(1, expectedMm * 0.02) };
  }

  const api = { MAX_BYTES, HISTORY_BYTES, FORMATS, ReferenceImageError, inspectImage, verifyDecodedSize, pixelToWorld, worldToPixel,
    referenceBounds, insideImage, place, calibrateReference, rotateReference, alignReference, verifyReference };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.roomReference = api;
})(globalThis);
