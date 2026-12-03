/* Local, non-AI answer-key reader.
 * Finds both empty and blue-filled answer bubbles from their circular outlines.
 * It does not assume a fixed number of tables or rows. Ambiguous rows fail closed.
 */
(function () {
  'use strict';
  const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  let pdfPromise;

  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!pdfPromise) pdfPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = PDFJS_URL;
      script.onload = () => {
        if (!window.pdfjsLib) reject(new Error('تعذر تحميل قارئ PDF.'));
        else {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
          resolve(window.pdfjsLib);
        }
      };
      script.onerror = () => reject(new Error('تعذر تحميل مكتبة قراءة PDF. تحقق من الاتصال بالإنترنت.'));
      document.head.appendChild(script);
    });
    return pdfPromise;
  }

  function isBlue(r, g, b) {
    return b > 125 && g > 75 && b > r * 1.35 && g > r * 1.15 && b - g < 105;
  }

  function blueComponents(imageData, width, height) {
    const d = imageData.data, seen = new Uint8Array(width * height), found = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const start = y * width + x, pi = start * 4;
      if (seen[start] || !isBlue(d[pi], d[pi + 1], d[pi + 2])) continue;
      const stack = [start]; seen[start] = 1;
      let minX = x, maxX = x, minY = y, maxY = y, count = 0, sumX = 0, sumY = 0;
      while (stack.length) {
        const p = stack.pop(), cx = p % width, cy = (p / width) | 0;
        count++; sumX += cx; sumY += cy;
        minX = Math.min(minX, cx); maxX = Math.max(maxX, cx); minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
        for (let yy = Math.max(0, cy - 1); yy <= Math.min(height - 1, cy + 1); yy++) {
          for (let xx = Math.max(0, cx - 1); xx <= Math.min(width - 1, cx + 1); xx++) {
            const q = yy * width + xx;
            if (!seen[q] && isBlue(d[q * 4], d[q * 4 + 1], d[q * 4 + 2])) { seen[q] = 1; stack.push(q); }
          }
        }
      }
      const bw = maxX - minX + 1, bh = maxY - minY + 1;
      if (count > 500 && bw > 22 && bh > 22 && bw / bh > .72 && bw / bh < 1.35) {
        found.push({ x: sumX / count, y: sumY / count, area: count });
      }
    }
    return found;
  }

  function isDarkOutline(r, g, b) {
    // Covers the maroon/black outlines used by common printed answer sheets.
    return (r < 180 && g < 155 && b < 180 && r - g > 5) || (r < 105 && g < 105 && b < 105);
  }

  function median(values) {
    if (!values.length) return 0;
    const a = [...values].sort((x, y) => x - y);
    return a[Math.floor(a.length / 2)];
  }

  function clusterValues(values, tolerance) {
    const groups = [];
    for (const value of [...values].sort((a, b) => a - b)) {
      const last = groups[groups.length - 1];
      if (!last || value - last.values[last.values.length - 1] > tolerance) groups.push({ values: [value] });
      else last.values.push(value);
    }
    return groups.map(g => g.values.reduce((a, b) => a + b, 0) / g.values.length);
  }

  function detectCircleCenters(imageData, width, height, marks) {
    const d = imageData.data;
    const radius = Math.max(10, Math.round(width * .0185));
    const offsets = [];
    for (let i = 0; i < 32; i++) {
      const angle = i * Math.PI * 2 / 32;
      offsets.push([Math.round(radius * Math.cos(angle)), Math.round(radius * Math.sin(angle))]);
    }
    const candidates = [];
    // Search around the marked-answer area, with enough margin to include all four columns
    // even when the selected answers happen to be concentrated in the middle columns.
    const minMarkX = Math.min(...marks.map(m => m.x)), maxMarkX = Math.max(...marks.map(m => m.x));
    const minMarkY = Math.min(...marks.map(m => m.y)), maxMarkY = Math.max(...marks.map(m => m.y));
    const xStart = Math.max(radius + 2, Math.floor(minMarkX - radius * 5));
    const xEnd = Math.min(width - radius - 2, Math.ceil(maxMarkX + radius * 5));
    const yStart = Math.max(radius + 2, Math.floor(minMarkY - radius * 3));
    const yEnd = Math.min(height - radius - 2, Math.ceil(maxMarkY + radius * 3));
    for (let y = yStart; y < yEnd; y += 2) {
      for (let x = xStart; x < xEnd; x += 2) {
        let score = 0;
        for (const [dx, dy] of offsets) {
          const p = ((y + dy) * width + x + dx) * 4;
          if (isDarkOutline(d[p], d[p + 1], d[p + 2])) score++;
        }
        if (score >= 17) candidates.push({ x, y, score });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const centers = [];
    const minDistance2 = Math.pow(radius * .55, 2);
    for (const c of candidates) {
      if (centers.every(p => Math.pow(p.x - c.x, 2) + Math.pow(p.y - c.y, 2) > minDistance2)) centers.push(c);
    }
    return { centers, radius };
  }

  function bestFourColumns(group, radius) {
    if (group.length < 4) return null;
    let best = null;
    for (let a = 0; a < group.length - 3; a++) {
      for (let b = a + 1; b < group.length - 2; b++) {
        for (let c = b + 1; c < group.length - 1; c++) {
          for (let e = c + 1; e < group.length; e++) {
            const cols = [group[a], group[b], group[c], group[e]];
            const gaps = [cols[1] - cols[0], cols[2] - cols[1], cols[3] - cols[2]];
            const avg = gaps.reduce((s, v) => s + v, 0) / 3;
            if (avg < radius * 1.7 || avg > radius * 3.9) continue;
            const cv = Math.sqrt(gaps.reduce((s, v) => s + Math.pow(v - avg, 2), 0) / 3) / avg;
            if (!best || cv < best.cv) best = { cols, cv };
          }
        }
      }
    }
    return best && best.cv <= .22 ? best.cols : null;
  }

  function detectPanels(circleCenters, radius) {
    const tolerance = radius * .68;
    const xs = clusterValues(circleCenters.map(p => p.x), tolerance);
    const xGroups = [];
    for (const x of xs) {
      const last = xGroups[xGroups.length - 1];
      if (!last || x - last[last.length - 1] > radius * 4.3) xGroups.push([x]);
      else last.push(x);
    }

    const panels = [];
    for (const xGroup of xGroups) {
      const columns = bestFourColumns(xGroup, radius);
      if (!columns) continue;
      const relevant = circleCenters.filter(p => columns.some(x => Math.abs(p.x - x) <= radius * .58));
      const ys = clusterValues(relevant.map(p => p.y), radius * .78);
      if (ys.length < 1) continue;
      const rows = ys.map(y => ({ y, circles: columns.map(x => {
        const matches = relevant.filter(p => Math.abs(p.x - x) <= radius * .58 && Math.abs(p.y - y) <= radius * .78);
        return matches.length ? matches.sort((a, b) => b.score - a.score)[0] : null;
      }) }));
      if (rows.some(row => row.circles.some(c => !c))) continue;

      const gaps = rows.slice(1).map((r, i) => r.y - rows[i].y);
      const normalStep = median(gaps.filter(g => g <= median(gaps) * 1.8));
      const splitGap = normalStep ? normalStep * 1.55 : radius * 3.2;
      let band = [];
      for (const row of rows) {
        if (band.length && row.y - band[band.length - 1].y > splitGap) {
          panels.push({ x: columns.reduce((a, b) => a + b, 0) / 4, y: band[0].y, columns, rows: band });
          band = [];
        }
        band.push(row);
      }
      if (band.length) panels.push({ x: columns.reduce((a, b) => a + b, 0) / 4, y: band[0].y, columns, rows: band });
    }
    return panels;
  }

  // Read printed row numbers when the PDF text layer exposes them. Some PDFs
  // encode these digits incorrectly, so the established geometric row-order
  // fallback remains active whenever a printed number cannot be read.
  function attachPrintedNumbers(page, viewport, panels, radius) {
    return page.getTextContent().then(content => {
      const labels = [];
      for (const item of content.items || []) {
        if (typeof item.str !== 'string') continue;
        const match = item.str.trim().match(/^(?:\(\s*)?(\d{1,4})(?:\s*\))?[.):]?$/);
        if (!match) continue;
        const point = viewport.convertToViewportPoint(item.transform?.[4] || 0, item.transform?.[5] || 0);
        labels.push({ number: Number(match[1]), x: point[0], y: point[1] });
      }
      const used = new Set();
      for (const panel of panels) for (const row of panel.rows) {
        const firstCircleX = panel.columns[0];
        const candidates = labels.filter(label => !used.has(label) && label.x < firstCircleX &&
          firstCircleX - label.x <= radius * 6 && Math.abs(label.y - row.y) <= radius * 1.25);
        candidates.sort((a, b) => Math.abs(a.y - row.y) - Math.abs(b.y - row.y));
        if (candidates.length && (candidates.length === 1 ||
            Math.abs(candidates[0].y - row.y) + radius * .08 < Math.abs(candidates[1].y - row.y))) {
          row.printedNumber = candidates[0].number;
          used.add(candidates[0]);
        }
      }
    });
  }


  // Fallback that samples the interior of each detected bubble directly.
  // Some PDFs split/anti-alias the blue fill into small components, so the
  // connected-component threshold can miss a selected answer. The center disk
  // avoids the printed lowercase letter and the outline.
  function bubbleBlueRatio(imageData, width, height, circle, radius) {
    const data = imageData.data;
    const sampleRadius = Math.max(3, Math.round(radius * .42));
    let total = 0, blue = 0;
    for (let dy = -sampleRadius; dy <= sampleRadius; dy++) {
      for (let dx = -sampleRadius; dx <= sampleRadius; dx++) {
        if (dx * dx + dy * dy > sampleRadius * sampleRadius) continue;
        const x = Math.round(circle.x + dx), y = Math.round(circle.y + dy);
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const i = (y * width + x) * 4;
        total++;
        if (isBlue(data[i], data[i + 1], data[i + 2])) blue++;
      }
    }
    return total ? blue / total : 0;
  }

  function matchBlueMarks(panels, marks, radius, imageData, width, height) {
    const answers = {};
    const ordered = [...panels].sort((a, b) => {
      if (Math.abs(a.y - b.y) <= radius * 2.2) return a.x - b.x;
      return a.y - b.y;
    });
    let questionNumber = 1, unclearCount = 0, matchedCount = 0;
    for (const panel of ordered) {
      for (const row of panel.rows) {
        const rowNumber = Number.isInteger(row.printedNumber) && row.printedNumber > 0
          ? row.printedNumber : questionNumber;
        const blueRatios = row.circles.map(circle => bubbleBlueRatio(imageData, width, height, circle, radius));
        const filled = blueRatios.map((ratio, column) => ({ ratio, column })).filter(item => item.ratio >= .20);
        const near = marks.map(mark => {
          let nearest = { distance: Infinity, column: -1 };
          row.circles.forEach((circle, index) => {
            const distance = Math.hypot(mark.x - circle.x, mark.y - circle.y);
            if (distance < nearest.distance) nearest = { distance, column: index };
          });
          return { ...nearest, mark };
        }).filter(x => x.distance <= radius * .72);
        // Direct fill sampling takes priority when exactly one bubble is clearly
        // blue. The original component detector remains a fallback for other PDFs.
        const selectedColumn = filled.length === 1 ? filled[0].column : (filled.length === 0 && near.length === 1 ? near[0].column : -1);
        if (selectedColumn >= 0 && !Object.prototype.hasOwnProperty.call(answers, String(rowNumber))) {
          answers[String(rowNumber)] = 'ABCD'[selectedColumn];
          matchedCount++;
        } else unclearCount++;
        questionNumber++;
      }
    }
    return { answers, count: questionNumber - 1, matchedCount, unclearCount, panelCount: ordered.length };
  }

  async function detect(file) {
    const lib = await loadPdfJs();
    const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useWorkerFetch: false, isEvalSupported: false }).promise;
    const candidates = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n), viewport = page.getViewport({ scale: 1.8 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      await page.render({ canvasContext: ctx, viewport }).promise;
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const marks = blueComponents(imageData, canvas.width, canvas.height);
      if (marks.length >= 3) {
        const detected = detectCircleCenters(imageData, canvas.width, canvas.height, marks);
        const panels = detectPanels(detected.centers, detected.radius);
        if (panels.length) {
          await attachPrintedNumbers(page, viewport, panels, detected.radius);
          candidates.push({ page: n, marks, panels, radius: detected.radius, imageData, width: canvas.width, height: canvas.height, count: panels.reduce((s, p) => s + p.rows.length, 0) });
        }
      }
      canvas.width = canvas.height = 1;
    }
    if (!candidates.length) return { answers: {}, message: 'لم يتم العثور على شبكة دوائر واضحة. ستظل الأسئلة قابلة للاستيراد وتُترك الإجابات للمراجعة اليدوية.' };
    candidates.sort((a, b) => b.count - a.count || b.marks.length - a.marks.length);
    const best = candidates[0];
    const matched = matchBlueMarks(best.panels, best.marks, best.radius, best.imageData, best.width, best.height);
    if (!matched.count || !matched.matchedCount) return { answers: {}, message: 'تم اكتشاف الجداول لكن تعذر تحديد أي إجابة بثقة؛ ستُترك الإجابات للمراجعة اليدوية.' };
    const warning = matched.unclearCount ? `، و${matched.unclearCount} إجابة غير واضحة تُركت للمراجعة` : '';
    return { answers: matched.answers, message: `تم التعرف على ${matched.matchedCount} من ${matched.count} إجابة في ${matched.panelCount} جدول بالصفحة ${best.page}${warning}.` };
  }

  window.MedQAnswerKeyReader = { detect };
})();
