// Pure 2D Top-Down Episode Blocking Diagram Builder & Canvas Renderer (browser & Node safe)

const CUT_PALETTE = [
  '#38BDF8', '#F472B6', '#4ADE80', '#FBBF24',
  '#A78BFA', '#FB923C', '#2DD4BF', '#F87171',
];

function itemBounds2D(it) {
  const cx = Number(it.centerX ?? it.x ?? 0);
  const cz = Number(it.centerZ ?? it.z ?? 0);
  if (
    Number.isFinite(it.worldMinX) && Number.isFinite(it.worldMaxX) &&
    Number.isFinite(it.worldMinZ) && Number.isFinite(it.worldMaxZ)
  ) {
    return {
      minX: it.worldMinX,
      maxX: it.worldMaxX,
      minZ: it.worldMinZ,
      maxZ: it.worldMaxZ,
      centerX: cx,
      centerZ: cz,
    };
  }
  const hx = Math.max(0.18, Number(it.halfX ?? 0.32));
  const hz = Math.max(0.18, Number(it.halfZ ?? 0.32));
  return {
    minX: cx - hx,
    maxX: cx + hx,
    minZ: cz - hz,
    maxZ: cz + hz,
    centerX: cx,
    centerZ: cz,
  };
}

/**
 * Group episode cuts & scene furniture into normalized per-room top-down blocking descriptors.
 */
export function buildBlockingRoomLayouts(episode, scenesData = {}, cutSnapshots = []) {
  const cuts = episode?.cuts || [];
  const cutOrder = new Map(cuts.map((c, idx) => [c.id, idx]));
  const snapByCut = new Map((cutSnapshots || []).map((s) => [s.cutId, s]));

  const roomNames = [];
  const seenRooms = new Set();
  for (const c of cuts) {
    if (c.room && !seenRooms.has(c.room)) {
      seenRooms.add(c.room);
      roomNames.push(c.room);
    }
  }
  for (const r of Object.keys(scenesData || {})) {
    if (!seenRooms.has(r)) {
      seenRooms.add(r);
      roomNames.push(r);
    }
  }

  const rooms = roomNames.map((roomName) => {
    const rData = scenesData?.[roomName] || {};
    const size = Array.isArray(rData.size) && rData.size.length >= 2
      ? [Number(rData.size[0]) || 6, Number(rData.size[1]) || 6]
      : [6, 6];

    const furniture = (rData.items || [])
      .filter((it) => !it.isFloorFlat && it.role !== 'floor')
      .map((it) => ({
        id: it.id,
        role: it.role || 'prop',
        rotY: Number(it.rotY || 0),
        ...itemBounds2D(it),
      }));

    const roomCuts = [];
    for (const c of cuts) {
      if (c.room !== roomName) continue;
      const idx = cutOrder.get(c.id) ?? roomCuts.length;
      const snap = snapByCut.get(c.id);
      const camPos = snap?.cameraPos || c.camera?.from?.pos || [0, 1.5, 2.5];
      const camTarget = snap?.cameraTarget || c.camera?.from?.target || [0, 1.2, 0];
      const fovDeg = Number(snap?.fovDeg || c.camera?.from?.fov || 40);
      const actors = snap?.actors
        ? snap.actors.map((a) => ({
          id: a.id,
          x: Number(a.pos?.[0] ?? 0),
          z: Number(a.pos?.[2] ?? 0),
          yaw: Number(a.yaw ?? 0),
        }))
        : (c.actors || []).map((a) => ({
          id: a.id,
          x: Number(a.pos?.[0] ?? 0),
          z: Number(a.pos?.[2] ?? 0),
          yaw: Number(a.yaw ?? 0),
        }));

      roomCuts.push({
        cutId: c.id,
        index: idx,
        color: CUT_PALETTE[idx % CUT_PALETTE.length],
        camera: {
          x: Number(camPos[0] ?? 0),
          z: Number(camPos[2] ?? 0),
          targetX: Number(camTarget[0] ?? 0),
          targetZ: Number(camTarget[2] ?? 0),
          fovDeg,
        },
        actors,
      });
    }

    return {
      room: roomName,
      size,
      shellType: rData.shell?.type || 'interior',
      furniture,
      cuts: roomCuts,
    };
  });

  return { rooms, totalCuts: cuts.length };
}

function furnitureFill(role) {
  if (role === 'seat' || role === 'bed') return 'rgba(59, 130, 246, 0.24)';
  if (role === 'table' || role === 'desk' || role === 'surface') return 'rgba(245, 158, 11, 0.24)';
  if (role === 'door' || role === 'window' || role === 'wall') return 'rgba(148, 163, 184, 0.28)';
  return 'rgba(100, 116, 139, 0.22)';
}

/**
 * Render the multi-room 2D top-down blocking diagram onto a 2D canvas context.
 */
export function renderBlockingDiagramToCanvas(ctx, width, height, diagram, { title = 'BLOCKING MAP' } = {}) {
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, width, height);

  ctx.font = 'bold 24px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.fillText(title, 26, 42);

  const rooms = diagram?.rooms || [];
  if (!rooms.length) {
    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#94A3B8';
    ctx.fillText('No rooms compiled.', 26, 86);
    return;
  }

  const pad = 26;
  const gap = 20;
  const headerH = 64;
  const cols = rooms.length <= 1 ? 1 : 2;
  const rows = Math.max(1, Math.ceil(rooms.length / cols));
  const cardW = Math.floor((width - pad * 2 - (cols - 1) * gap) / cols);
  const cardH = Math.floor((height - headerH - pad - (rows - 1) * gap) / rows);

  rooms.forEach((rm, rIdx) => {
    const col = rIdx % cols;
    const row = Math.floor(rIdx / cols);
    const cx = pad + col * (cardW + gap);
    const cy = headerH + row * (cardH + gap);

    ctx.fillStyle = '#141923';
    ctx.strokeStyle = '#293244';
    ctx.lineWidth = 2;
    ctx.fillRect(cx, cy, cardW, cardH);
    ctx.strokeRect(cx, cy, cardW, cardH);

    ctx.font = 'bold 16px sans-serif';
    ctx.fillStyle = '#E2E8F0';
    ctx.fillText(
      `ROOM: ${rm.room} (${rm.size[0].toFixed(1)}m × ${rm.size[1].toFixed(1)}m · ${rm.cuts.length} cuts)`,
      cx + 14,
      cy + 26
    );

    const innerX = cx + 18;
    const innerY = cy + 40;
    const innerW = cardW - 36;
    const innerH = cardH - 86;

    const worldW = Math.max(2, rm.size[0]) + 2.0;
    const worldD = Math.max(2, rm.size[1]) + 2.0;
    const scale = Math.min(innerW / worldW, innerH / worldD);
    const originX = innerX + innerW * 0.5;
    const originZ = innerY + innerH * 0.5;
    const toPx = (wx, wz) => [originX + wx * scale, originZ + wz * scale];

    // 1m grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.10)';
    ctx.lineWidth = 1;
    const halfW = rm.size[0] * 0.5;
    const halfD = rm.size[1] * 0.5;
    for (let gx = -Math.floor(halfW); gx <= Math.floor(halfW); gx++) {
      const [px0, py0] = toPx(gx, -halfD);
      const [px1, py1] = toPx(gx, halfD);
      ctx.beginPath();
      ctx.moveTo(px0, py0);
      ctx.lineTo(px1, py1);
      ctx.stroke();
    }
    for (let gz = -Math.floor(halfD); gz <= Math.floor(halfD); gz++) {
      const [px0, py0] = toPx(-halfW, gz);
      const [px1, py1] = toPx(halfW, gz);
      ctx.beginPath();
      ctx.moveTo(px0, py0);
      ctx.lineTo(px1, py1);
      ctx.stroke();
    }

    // Room perimeter
    const [rx0, rz0] = toPx(-halfW, -halfD);
    const [rx1, rz1] = toPx(halfW, halfD);
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 2;
    ctx.strokeRect(rx0, rz0, rx1 - rx0, rz1 - rz0);

    // Furniture
    for (const f of rm.furniture) {
      const [fx0, fz0] = toPx(f.minX, f.minZ);
      const [fx1, fz1] = toPx(f.maxX, f.maxZ);
      const fw = Math.max(6, fx1 - fx0);
      const fh = Math.max(6, fz1 - fz0);
      ctx.fillStyle = furnitureFill(f.role);
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.45)';
      ctx.lineWidth = 1;
      ctx.fillRect(fx0, fz0, fw, fh);
      ctx.strokeRect(fx0, fz0, fw, fh);
      ctx.font = '10px monospace';
      ctx.fillStyle = '#94A3B8';
      ctx.fillText(String(f.id).slice(0, 14), fx0 + 3, fz0 + 11);
    }

    // Cut camera frustums & actor positions
    for (const ct of rm.cuts) {
      const [camPx, camPz] = toPx(ct.camera.x, ct.camera.z);
      const [tgtPx, tgtPz] = toPx(ct.camera.targetX, ct.camera.targetZ);
      const dx = tgtPx - camPx;
      const dz = tgtPz - camPz;
      const aimAngle = Math.atan2(dz, dx);
      const halfFov = Math.max(0.22, Math.min(0.95, ((ct.camera.fovDeg || 40) * Math.PI) / 360));
      const coneLen = Math.max(36, Math.min(130, Math.hypot(dx, dz) || 70));

      ctx.fillStyle = `${ct.color}28`;
      ctx.strokeStyle = `${ct.color}AA`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(camPx, camPz);
      ctx.lineTo(camPx + Math.cos(aimAngle - halfFov) * coneLen, camPz + Math.sin(aimAngle - halfFov) * coneLen);
      ctx.lineTo(camPx + Math.cos(aimAngle + halfFov) * coneLen, camPz + Math.sin(aimAngle + halfFov) * coneLen);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Camera dot + cut badge
      ctx.fillStyle = ct.color;
      ctx.beginPath();
      ctx.arc(camPx, camPz, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = 'bold 11px monospace';
      ctx.fillStyle = ct.color;
      ctx.fillText(ct.cutId, camPx + 7, camPz - 4);

      // Actors
      for (const a of ct.actors) {
        const [ax, az] = toPx(a.x, a.z);
        ctx.fillStyle = ct.color;
        ctx.strokeStyle = '#0D0F14';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(ax, az, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Facing yaw arrow (yaw=0 -> +Z)
        const gx = Math.sin(a.yaw) * 14;
        const gz = Math.cos(a.yaw) * 14;
        ctx.strokeStyle = ct.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(ax, az);
        ctx.lineTo(ax + gx, az + gz);
        ctx.stroke();

        ctx.font = '10px sans-serif';
        ctx.fillStyle = '#F8FAFC';
        ctx.fillText(`${a.id}`, ax + 8, az + 10);
      }
    }

    // Bottom legend
    let lx = cx + 14;
    const ly = cy + cardH - 16;
    ctx.font = 'bold 11px monospace';
    for (const ct of rm.cuts.slice(0, 12)) {
      ctx.fillStyle = ct.color;
      ctx.fillRect(lx, ly - 9, 10, 10);
      ctx.fillStyle = '#CBD5E1';
      ctx.fillText(ct.cutId, lx + 14, ly);
      lx += 48;
      if (lx > cx + cardW - 56) break;
    }
  });
}
