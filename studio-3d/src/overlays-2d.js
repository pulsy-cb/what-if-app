// High-resolution 2D French Smartphone Inserts & Word-Synced Subtitles (1080x1920)

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function easeOutBack(t) {
  const c1 = 1.70158, c3 = c1 + 1;
  const x = Math.max(0, Math.min(1, t));
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/**
 * C02 (1.50s - 2.46s): Crisp French group-add notification card over darkened 3D scene
 */
export function drawGroupNotifInsert(ctx, tSec, W, H) {
  const localT = tSec - 1.50;
  const pop = easeOutBack(localT / 0.28);

  ctx.save();
  ctx.fillStyle = 'rgba(10, 14, 24, 0.56)';
  ctx.fillRect(0, 0, W, H);

  const cardW = W * 0.84;
  const cardH = 330;
  const cx = W / 2;
  const cy = H * 0.44;
  ctx.translate(cx, cy);
  ctx.scale(0.85 + 0.15 * pop, 0.85 + 0.15 * pop);

  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 32;
  ctx.fillStyle = '#F8FAFC';
  roundRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 36);
  ctx.fill();
  ctx.shadowBlur = 0;

  // Accent header strip
  ctx.fillStyle = '#6D28D9';
  roundRect(ctx, -cardW / 2, -cardH / 2, cardW, 74, 36);
  ctx.fill();
  ctx.fillRect(-cardW / 2, -cardH / 2 + 40, cardW, 34);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 30px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('NOUVEAU GROUPE · BAL DE PROMO', -cardW / 2 + 34, -cardH / 2 + 48);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 42px sans-serif';
  ctx.fillText('Lina a été ajoutée', -cardW / 2 + 34, -cardH / 2 + 150);

  ctx.fillStyle = '#475569';
  ctx.font = '32px sans-serif';
  ctx.fillText('par Chloé · 18 membres en ligne', -cardW / 2 + 34, -cardH / 2 + 204);

  // Pill badge
  ctx.fillStyle = '#EDE9FE';
  roundRect(ctx, -cardW / 2 + 34, -cardH / 2 + 236, 360, 56, 28);
  ctx.fill();
  ctx.fillStyle = '#5B21B6';
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText('Bal du Lycée · Samedi', -cardW / 2 + 56, -cardH / 2 + 274);

  ctx.restore();
}

/**
 * C10 (13.43s - 16.53s): Full-frame crisp French smartphone chat insert synced to Deepgram word timestamps!
 */
export function drawSmartphoneChatInsert(ctx, tSec, W, H) {
  ctx.save();
  ctx.fillStyle = 'rgba(8, 12, 22, 0.72)';
  ctx.fillRect(0, 0, W, H);

  const phoneW = W * 0.80;
  const phoneH = H * 0.62;
  const px = (W - phoneW) / 2;
  const py = H * 0.14;

  // Phone bezel
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 40;
  ctx.fillStyle = '#111827';
  roundRect(ctx, px - 18, py - 18, phoneW + 36, phoneH + 36, 56);
  ctx.fill();
  ctx.shadowBlur = 0;

  // Phone screen
  ctx.fillStyle = '#F1F5F9';
  roundRect(ctx, px, py, phoneW, phoneH, 42);
  ctx.fill();

  // Top bar
  ctx.fillStyle = '#1E293B';
  roundRect(ctx, px, py, phoneW, 130, 42);
  ctx.fill();
  ctx.fillRect(px, py + 76, phoneW, 54);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 36px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Groupe Bal de Promo', px + 36, py + 66);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '26px sans-serif';
  ctx.fillText('Chloé, Lucas, Enzo et 15 autres', px + 36, py + 108);

  const msgs = [
    { at: 13.45, sender: 'Lucas', text: 'Vous êtes sûrs qu\'elle va venir ?', color: '#FFFFFF', txtColor: '#0F172A' },
    { at: 14.18, sender: 'Chloé', text: 'On prépare la « blague au slime » !', color: '#FEE2E2', txtColor: '#991B1B', border: '#EF4444' },
    { at: 15.20, sender: 'Enzo', text: '« Elle va pas s\'y attendre » mdrr', color: '#FEE2E2', txtColor: '#991B1B', border: '#EF4444' },
    { at: 16.05, sender: 'Chloé', text: 'Personne ne dit rien devant elle !', color: '#FEF3C7', txtColor: '#92400E', border: '#F59E0B' },
  ];

  let curY = py + 178;
  for (const m of msgs) {
    if (tSec < m.at) continue;
    const pop = easeOutBack((tSec - m.at) / 0.24);
    ctx.save();
    ctx.translate(px + 34, curY);
    ctx.scale(0.88 + 0.12 * pop, 0.88 + 0.12 * pop);

    ctx.fillStyle = '#64748B';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(m.sender, 8, 22);

    const bw = phoneW - 72;
    const bh = 112;
    ctx.fillStyle = m.color;
    roundRect(ctx, 0, 34, bw, bh, 26);
    ctx.fill();
    if (m.border) {
      ctx.strokeStyle = m.border;
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    ctx.fillStyle = m.txtColor;
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(m.text, 24, 102);

    ctx.restore();
    curY += 186;
  }

  ctx.restore();
}

/**
 * Crisp 1-2 word French subtitles synced directly to Deepgram `words.json`
 */
export function drawSyncedSubtitles(ctx, words, tSec, W, H, isDialogue = false) {
  if (!words || !words.length) return;
  let activeIdx = -1;
  for (let i = 0; i < words.length; i++) {
    if (tSec >= words[i].s && tSec <= words[i].e + 0.12) {
      activeIdx = i;
      break;
    }
  }
  if (activeIdx < 0) return;

  // Pair into 2-word chunks (clean Storytime pacing)
  const chunkStart = Math.floor(activeIdx / 2) * 2;
  const chunk = words.slice(chunkStart, Math.min(words.length, chunkStart + 2));
  const text = chunk.map((x) => `${x.w}${x.p || ''}`).join(' ').toUpperCase();

  ctx.save();
  ctx.font = '900 66px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const y = H * 0.85;

  // Dark pill backdrop + bold stroke for high readability
  const metrics = ctx.measureText(text);
  const bw = Math.min(W - 80, metrics.width + 64);
  ctx.fillStyle = 'rgba(10, 14, 24, 0.62)';
  roundRect(ctx, W / 2 - bw / 2, y - 54, bw, 108, 26);
  ctx.fill();

  ctx.lineWidth = 12;
  ctx.strokeStyle = '#0B0F19';
  ctx.lineJoin = 'round';
  ctx.strokeText(text, W / 2, y);

  ctx.fillStyle = isDialogue ? '#FDE047' : '#FFFFFF';
  ctx.fillText(text, W / 2, y);
  ctx.restore();
}

/**
 * Generic data-driven 2D overlay renderer for episode_3d.json cuts.
 * Supports: { type: "notif", header, title, subtitle, badge },
 *           { type: "chat", groupTitle, members, messages: [{ at, sender, text, tone }] },
 *           { type: "title_card", title, subtitle }
 */
export function drawOverlay2D(ctx, spec, tSec, cutStartSec, W, H, extras = {}) {
  if (!spec || typeof spec !== 'object') return;
  const isLandscape = W > H;

  if (spec.type === 'notif') {
    const pop = easeOutBack((tSec - cutStartSec) / 0.28);
    ctx.save();
    ctx.fillStyle = 'rgba(10, 14, 24, 0.50)';
    ctx.fillRect(0, 0, W, H);

    const cardW = isLandscape ? Math.min(880, W * 0.56) : W * 0.84;
    const cardH = 330;
    ctx.translate(W / 2, H * 0.44);
    ctx.scale(0.85 + 0.15 * pop, 0.85 + 0.15 * pop);

    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 32;
    ctx.fillStyle = '#F8FAFC';
    roundRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 36);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = spec.accent || '#6D28D9';
    roundRect(ctx, -cardW / 2, -cardH / 2, cardW, 74, 36);
    ctx.fill();
    ctx.fillRect(-cardW / 2, -cardH / 2 + 40, cardW, 34);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(String(spec.header || 'NOTIFICATION'), -cardW / 2 + 34, -cardH / 2 + 48);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 40px sans-serif';
    ctx.fillText(String(spec.title || ''), -cardW / 2 + 34, -cardH / 2 + 150);

    ctx.fillStyle = '#475569';
    ctx.font = '30px sans-serif';
    ctx.fillText(String(spec.subtitle || ''), -cardW / 2 + 34, -cardH / 2 + 204);

    if (spec.badge) {
      ctx.fillStyle = '#EDE9FE';
      roundRect(ctx, -cardW / 2 + 34, -cardH / 2 + 236, Math.min(cardW - 68, 420), 56, 28);
      ctx.fill();
      ctx.fillStyle = '#5B21B6';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText(String(spec.badge), -cardW / 2 + 56, -cardH / 2 + 274);
    }
    ctx.restore();
    return;
  }

  if (spec.type === 'chat') {
    ctx.save();
    ctx.fillStyle = 'rgba(8, 12, 22, 0.68)';
    ctx.fillRect(0, 0, W, H);

    const phoneW = isLandscape ? Math.min(760, W * 0.46) : W * 0.80;
    const phoneH = isLandscape ? H * 0.78 : H * 0.62;
    const px = (W - phoneW) / 2;
    const py = isLandscape ? H * 0.08 : H * 0.14;

    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 40;
    ctx.fillStyle = '#111827';
    roundRect(ctx, px - 18, py - 18, phoneW + 36, phoneH + 36, 56);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#F1F5F9';
    roundRect(ctx, px, py, phoneW, phoneH, 42);
    ctx.fill();

    ctx.fillStyle = '#1E293B';
    roundRect(ctx, px, py, phoneW, 130, 42);
    ctx.fill();
    ctx.fillRect(px, py + 76, phoneW, 54);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(String(spec.groupTitle || 'Messages'), px + 36, py + 66);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '24px sans-serif';
    ctx.fillText(String(spec.members || ''), px + 36, py + 108);

    const toneStyles = {
      normal: { color: '#FFFFFF', txtColor: '#0F172A', border: null },
      alert:  { color: '#FEE2E2', txtColor: '#991B1B', border: '#EF4444' },
      warn:   { color: '#FEF3C7', txtColor: '#92400E', border: '#F59E0B' },
    };

    let curY = py + 168;
    for (const m of (spec.messages || [])) {
      const atSec = m.at ?? cutStartSec;
      if (tSec < atSec) continue;
      const st = toneStyles[m.tone] || toneStyles.normal;
      const pop = easeOutBack((tSec - atSec) / 0.24);
      ctx.save();
      ctx.translate(px + 32, curY);
      ctx.scale(0.88 + 0.12 * pop, 0.88 + 0.12 * pop);

      ctx.fillStyle = '#64748B';
      ctx.font = 'bold 24px sans-serif';
      ctx.fillText(String(m.sender || ''), 8, 22);

      const bw = phoneW - 64;
      const bh = 104;
      ctx.fillStyle = st.color;
      roundRect(ctx, 0, 32, bw, bh, 24);
      ctx.fill();
      if (st.border) {
        ctx.strokeStyle = st.border;
        ctx.lineWidth = 4;
        ctx.stroke();
      }
      ctx.fillStyle = st.txtColor;
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText(String(m.text || ''), 22, 94);
      ctx.restore();
      curY += 168;
    }
    ctx.restore();
    return;
  }

  if (spec.type === 'story' || spec.type === 'phone_photo') {
    const pop = easeOutBack((tSec - cutStartSec) / 0.25);
    ctx.save();
    ctx.fillStyle = 'rgba(8, 12, 22, 0.58)';
    ctx.fillRect(0, 0, W, H);

    const cardW = isLandscape ? Math.min(540, W * 0.34) : W * 0.78;
    const cardH = isLandscape ? H * 0.78 : H * 0.54;
    const cx = W / 2, cy = H * 0.43;
    ctx.translate(cx, cy);
    ctx.scale(0.88 + 0.12 * pop, 0.88 + 0.12 * pop);

    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 36;
    ctx.fillStyle = '#0F172A';
    roundRect(ctx, -cardW / 2 - 14, -cardH / 2 - 14, cardW + 28, cardH + 28, 48);
    ctx.fill();
    ctx.shadowBlur = 0;

    if (extras?.pipCanvas) {
      // Clip to phone screen and draw real 3D rendered PiP scene cover-cropped
      ctx.save();
      roundRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 36);
      ctx.clip();

      const pw = extras.pipCanvas.width || 720;
      const ph = extras.pipCanvas.height || 960;
      const sc = Math.max(cardW / pw, cardH / ph);
      const dw = pw * sc;
      const dh = ph * sc;
      ctx.drawImage(extras.pipCanvas, -dw / 2, -dh / 2, dw, dh);

      // Subtle social-video top/bottom gradient vignette for text readability
      const vGrad = ctx.createLinearGradient(0, -cardH / 2, 0, cardH / 2);
      vGrad.addColorStop(0, 'rgba(15, 23, 42, 0.52)');
      vGrad.addColorStop(0.24, 'rgba(15, 23, 42, 0.0)');
      vGrad.addColorStop(0.72, 'rgba(15, 23, 42, 0.0)');
      vGrad.addColorStop(1, 'rgba(15, 23, 42, 0.58)');
      ctx.fillStyle = vGrad;
      ctx.fillRect(-cardW / 2, -cardH / 2, cardW, cardH);
      ctx.restore();
    } else {
      // Fallback gradient when no phoneScene 3D PiP is provided
      const grad = ctx.createLinearGradient(0, -cardH / 2, 0, cardH / 2);
      grad.addColorStop(0, '#60A5FA');
      grad.addColorStop(0.58, '#BAE6FD');
      grad.addColorStop(0.59, '#2563EB');
      grad.addColorStop(1, '#1E3A8A');
      ctx.fillStyle = grad;
      roundRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 36);
      ctx.fill();
    }

    // Story progress bar (animates over cut)
    const prog = Math.max(0.15, Math.min(0.95, 0.25 + (tSec - cutStartSec) * 0.45));
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    roundRect(ctx, -cardW / 2 + 24, -cardH / 2 + 24, cardW - 48, 8, 4);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    roundRect(ctx, -cardW / 2 + 24, -cardH / 2 + 24, (cardW - 48) * prog, 8, 4);
    ctx.fill();

    // Story header + LIVE badge
    if (spec.type === 'story') {
      ctx.fillStyle = '#EF4444';
      roundRect(ctx, -cardW / 2 + 24, -cardH / 2 + 46, 138, 36, 10);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('● EN DIRECT', -cardW / 2 + 93, -cardH / 2 + 71);
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(
      String(spec.author || 'STORY EN DIRECT'),
      -cardW / 2 + (spec.type === 'story' ? 176 : 28),
      -cardH / 2 + 72
    );

    // Alert / caption banner
    if (spec.banner) {
      ctx.fillStyle = '#DC2626';
      roundRect(ctx, -cardW / 2 + 32, cardH / 2 - 136, cardW - 64, 92, 20);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '900 34px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(spec.banner), 0, cardH / 2 - 78);
    }
    ctx.restore();
    return;
  }

  if (spec.type === 'title_card') {
    const pop = easeOutBack((tSec - cutStartSec) / 0.30);
    ctx.save();
    ctx.fillStyle = 'rgba(10, 14, 24, 0.56)';
    ctx.fillRect(0, 0, W, H);
    ctx.translate(W / 2, H * 0.46);
    ctx.scale(0.9 + 0.1 * pop, 0.9 + 0.1 * pop);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 72px sans-serif';
    ctx.fillText(String(spec.title || ''), 0, 0);
    if (spec.subtitle) {
      ctx.fillStyle = '#FDE047';
      ctx.font = 'bold 36px sans-serif';
      ctx.fillText(String(spec.subtitle), 0, 68);
    }
    ctx.restore();
    return;
  }

  if (spec.type === 'stamp') {
    const start = spec.atSec ?? cutStartSec;
    if (tSec < start) return;
    const pop = easeOutBack((tSec - start) / 0.22);
    const tones = {
      amber: { bg: '#FEF3C7', border: '#D97706', text: '#92400E' },
      red:   { bg: '#FEE2E2', border: '#DC2626', text: '#991B1B' },
      teal:  { bg: '#CCFBF1', border: '#0D9488', text: '#115E59' },
      ink:   { bg: '#0F172A', border: '#F8FAFC', text: '#F8FAFC' },
    };
    const pal = tones[spec.tone] || tones.amber;
    ctx.save();
    ctx.translate(W * 0.06, H * 0.08);
    ctx.scale(0.85 + 0.15 * pop, 0.85 + 0.15 * pop);
    ctx.font = '900 32px sans-serif';
    const text = String(spec.text || '');
    const sub = spec.sub ? String(spec.sub) : '';
    const tw = Math.max(ctx.measureText(text).width, sub ? ctx.measureText(sub).width * 0.8 : 0);
    const bw = Math.min(W * 0.88, tw + 56);
    const bh = sub ? 104 : 68;
    ctx.fillStyle = pal.bg;
    ctx.strokeStyle = pal.border;
    ctx.lineWidth = 4;
    roundRect(ctx, 0, 0, bw, bh, 18);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.text;
    ctx.textAlign = 'left';
    ctx.fillText(text, 24, 44);
    if (sub) {
      ctx.font = 'bold 24px sans-serif';
      ctx.globalAlpha = 0.85;
      ctx.fillText(sub, 24, 82);
    }
    ctx.restore();
    return;
  }

  if (spec.type === 'tag') {
    const start = spec.atSec ?? cutStartSec;
    if (tSec < start) return;
    const pop = easeOutBack((tSec - start) / 0.22);
    let mainText = String(spec.text || '');
    if (spec.count) {
      const from = Number(spec.count.from ?? 0);
      const to = Number(spec.count.to ?? 0);
      const dur = Math.max(0.15, Number(spec.count.durSec ?? 0.8));
      const u = Math.max(0, Math.min(1, (tSec - start) / dur));
      const val = Math.round(from + (to - from) * (1 - Math.pow(1 - u, 3)));
      mainText = `${val.toLocaleString('fr-FR')}${spec.count.suffix || ''}`;
    }
    ctx.save();
    ctx.translate(W * 0.5, H * 0.18);
    ctx.scale(0.8 + 0.2 * pop, 0.8 + 0.2 * pop);
    ctx.font = '900 54px sans-serif';
    const tw = ctx.measureText(mainText).width;
    const bw = Math.min(W * 0.86, tw + (spec.mark ? 120 : 72));
    const bh = spec.sub ? 130 : 94;
    ctx.fillStyle = '#0F172A';
    ctx.strokeStyle = spec.mark === 'x' ? '#EF4444' : spec.mark === 'check' ? '#22C55E' : '#FDE047';
    ctx.lineWidth = 5;
    roundRect(ctx, -bw / 2, -bh / 2, bw, bh, 24);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.fillText(mainText, spec.mark ? -18 : 0, spec.sub ? -4 : 16);
    if (spec.mark) {
      ctx.fillStyle = spec.mark === 'x' ? '#EF4444' : '#22C55E';
      ctx.font = '900 48px sans-serif';
      ctx.fillText(spec.mark === 'x' ? '✕' : '✓', bw / 2 - 42, spec.sub ? -4 : 16);
    }
    if (spec.sub) {
      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText(String(spec.sub), 0, 42);
    }
    ctx.restore();
  }
}

export function drawOverlays2D(ctx, cut, tSec, W, H, extras = {}) {
  if (cut.overlay) drawOverlay2D(ctx, cut.overlay, tSec, cut.startSec, W, H, extras);
  if (Array.isArray(cut.overlays)) {
    for (const ov of cut.overlays) {
      drawOverlay2D(ctx, ov, tSec, cut.startSec, W, H, extras);
    }
  }
}
