'use strict';

((root) => {
  function estimateWallpaperCost(report, rateInput, millimetresPerFoot) {
    const complete = report?.status === 'complete' && Number.isFinite(report.finalSelectedMm2) && report.finalSelectedMm2 >= 0;
    const areaMm2 = complete ? report.finalSelectedMm2 : report?.selectedMm2;
    const areaSqFt = Number.isFinite(areaMm2) && areaMm2 >= 0 &&
      Number.isFinite(millimetresPerFoot) && millimetresPerFoot > 0 ? areaMm2 / millimetresPerFoot ** 2 : null;
    const rateText = String(rateInput ?? '').trim();
    const price = /^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(rateText) ? Number(rateText) : NaN;

    if (rateText && !Number.isFinite(price)) return { status: 'invalid-price', areaSqFt };
    if (!complete || !Number.isFinite(areaSqFt)) return { status: 'incomplete-area', areaSqFt };
    if (!rateText) return { status: 'empty-price', areaSqFt };

    const total = areaSqFt * price;
    return Number.isFinite(total) ? { status: 'estimated', areaSqFt, total } : { status: 'cost-overflow', areaSqFt };
  }

  function createPanel() {
    const $ = id => document.getElementById(id);
    const rate = $('wallpaperPrice');
    const area = $('wallpaperCostArea');
    const areaLabel = $('wallpaperCostAreaLabel');
    const total = $('wallpaperCostTotal');
    const breakdown = $('wallpaperCostBreakdown');
    const status = $('wallpaperCostStatus');
    const money = new Intl.NumberFormat('en-IN', {
      style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2, trailingZeroDisplay: 'stripIfInteger',
    });
    const areaNumber = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 6 });
    let snapshot;

    function render(next = snapshot) {
      if (!next) return;
      snapshot = next;
      const report = snapshot.netSurfaces;
      const estimate = estimateWallpaperCost(report, rate.value, snapshot.surfaceUnits.ft);
      areaLabel.textContent = report.status === 'complete' ? 'Net selected coverage' :
        report.status === 'unresolved' ? 'Partial selected coverage' : 'Provisional selected coverage';
      const areaText = Number.isFinite(estimate.areaSqFt) ? areaNumber.format(estimate.areaSqFt) + ' sq ft' : '—';
      area.textContent = areaText;

      const messages = {
        'invalid-price': 'Enter a non-negative price, such as 85 or 80.50.',
        'incomplete-area': 'A complete coverage calculation is needed for a cost estimate.',
        'empty-price': 'Enter a price per square foot to estimate the material cost.',
        'cost-overflow': 'The area and price produce a total outside the supported range.',
      };
      const estimated = estimate.status === 'estimated';
      rate.setAttribute('aria-invalid', String(estimate.status === 'invalid-price'));
      total.textContent = estimated ? money.format(estimate.total) : '—';
      breakdown.textContent = estimated ? areaText + ' × ₹' + rate.value.trim().replace(/^\+/, '') + '/sq ft' : '';
      breakdown.hidden = !estimated;
      status.textContent = estimated ? 'Calculated using the full coverage precision.' : messages[estimate.status];
      status.classList.toggle('error', ['invalid-price', 'cost-overflow'].includes(estimate.status));
    }

    rate.addEventListener('input', () => render());
    return { render };
  }

  if (typeof module === 'object' && module.exports) module.exports = { estimateWallpaperCost };
  else root.roomWallpaperCost = { createPanel, estimateWallpaperCost };
})(globalThis);
