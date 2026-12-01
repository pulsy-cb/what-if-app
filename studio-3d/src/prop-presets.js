// Browser-safe built-in Storytime VRM-scale prop_recipe mini-library (12 presets)

export const PROP_PRESETS = Object.freeze({
  envelope: {
    name: 'envelope',
    category: 'document',
    description: 'Sealed paper envelope with flap and red wax seal',
    parts: [
      { id: 'body', role: 'primary', shape: 'box', size: [0.22, 0.012, 0.14], pos: [0, 0.006, 0], color: '#f8fafc', roughness: 0.85 },
      { id: 'flap', role: 'primary', shape: 'box', size: [0.20, 0.004, 0.075], pos: [0, 0.014, -0.025], rot: [6, 0, 0], color: '#e2e8f0', roughness: 0.85 },
      { id: 'seal', role: 'accent', shape: 'cylinder', size: [0.028, 0.005, 0.028], pos: [0, 0.018, 0.01], color: '#dc2626', roughness: 0.45 },
    ],
  },
  banknote: {
    name: 'banknote',
    category: 'money',
    description: 'Crisp banknote with center paper strap and emblem',
    parts: [
      { id: 'bill', role: 'primary', shape: 'box', size: [0.155, 0.006, 0.076], pos: [0, 0.003, 0], color: '#4ade80', roughness: 0.78 },
      { id: 'inner', role: 'primary', shape: 'box', size: [0.135, 0.007, 0.058], pos: [0, 0.0035, 0], color: '#86efac', roughness: 0.78 },
      { id: 'strap', role: 'accent', shape: 'box', size: [0.026, 0.009, 0.078], pos: [0, 0.0045, 0], color: '#fef08a', roughness: 0.65 },
    ],
  },
  key: {
    name: 'key',
    category: 'everyday',
    description: 'Metallic house key with bow ring, shaft and teeth',
    parts: [
      { id: 'bow', role: 'primary', shape: 'torus', size: [0.032, 0.007, 0.032], pos: [-0.032, 0.004, 0], rot: [90, 0, 0], color: '#eab308', metalness: 0.75, roughness: 0.28 },
      { id: 'shaft', role: 'primary', shape: 'box', size: [0.056, 0.005, 0.008], pos: [0.010, 0.004, 0], color: '#eab308', metalness: 0.75, roughness: 0.28 },
      { id: 'tooth_1', role: 'accent', shape: 'box', size: [0.007, 0.005, 0.012], pos: [0.022, 0.004, 0.008], color: '#ca8a04', metalness: 0.75, roughness: 0.3 },
      { id: 'tooth_2', role: 'accent', shape: 'box', size: [0.007, 0.005, 0.014], pos: [0.034, 0.004, 0.009], color: '#ca8a04', metalness: 0.75, roughness: 0.3 },
    ],
  },
  dossier: {
    name: 'dossier',
    category: 'document',
    description: 'Manila file folder with stacked pages and red confidential tab',
    parts: [
      { id: 'cover_bot', role: 'primary', shape: 'box', size: [0.30, 0.005, 0.22], pos: [0, 0.0025, 0], color: '#d97706', roughness: 0.8 },
      { id: 'pages', shape: 'box', size: [0.28, 0.014, 0.205], pos: [0, 0.012, 0], color: '#f8fafc', roughness: 0.9 },
      { id: 'cover_top', role: 'primary', shape: 'box', size: [0.30, 0.005, 0.22], pos: [0, 0.021, 0], color: '#f59e0b', roughness: 0.8 },
      { id: 'tab', role: 'accent', shape: 'box', size: [0.085, 0.006, 0.026], pos: [-0.08, 0.025, -0.10], color: '#dc2626', roughness: 0.65 },
    ],
  },
  smartphone_glow: {
    name: 'smartphone_glow',
    category: 'tech',
    description: 'Slim smartphone with glowing emissive screen and camera bump',
    parts: [
      { id: 'chassis', role: 'primary', shape: 'box', size: [0.075, 0.010, 0.155], pos: [0, 0.005, 0], color: '#1e293b', metalness: 0.55, roughness: 0.32 },
      { id: 'screen', role: 'accent', shape: 'box', size: [0.068, 0.004, 0.144], pos: [0, 0.0105, 0], color: '#38bdf8', emissive: '#38bdf8', emissiveIntensity: 0.9, roughness: 0.15 },
      { id: 'cam_bump', shape: 'box', size: [0.024, 0.004, 0.028], pos: [-0.020, 0.001, -0.056], color: '#0f172a', metalness: 0.7, roughness: 0.25 },
    ],
  },
  flashlight: {
    name: 'flashlight',
    category: 'tech',
    description: 'Handheld flashlight with flared bezel, switch and lit lens',
    parts: [
      { id: 'handle', role: 'primary', shape: 'cylinder', size: [0.036, 0.15, 0.036], pos: [0, 0.075, 0], color: '#334155', metalness: 0.45, roughness: 0.45 },
      { id: 'head', role: 'primary', shape: 'cylinder', size: [0.056, 0.06, 0.056], pos: [0, 0.175, 0], taper: -0.32, color: '#1e293b', metalness: 0.55, roughness: 0.35 },
      { id: 'lens', role: 'accent', shape: 'cylinder', size: [0.048, 0.008, 0.048], pos: [0, 0.206, 0], color: '#fef08a', emissive: '#fde047', emissiveIntensity: 1.1, roughness: 0.2 },
      { id: 'switch', role: 'accent', shape: 'box', size: [0.010, 0.020, 0.012], pos: [0, 0.135, 0.020], color: '#ef4444', roughness: 0.5 },
    ],
  },
  coffee_cup: {
    name: 'coffee_cup',
    category: 'kitchen',
    description: 'Ceramic coffee mug with handle and dark coffee fill',
    parts: [
      { id: 'mug', role: 'primary', shape: 'cylinder', size: [0.084, 0.095, 0.084], pos: [0, 0.0475, 0], taper: -0.08, color: '#f8fafc', roughness: 0.32 },
      { id: 'coffee', shape: 'cylinder', size: [0.072, 0.008, 0.072], pos: [0, 0.088, 0], color: '#451a03', roughness: 0.15 },
      { id: 'handle', role: 'accent', shape: 'torus', size: [0.052, 0.012, 0.052], pos: [0.044, 0.048, 0], color: '#cbd5e1', roughness: 0.35 },
    ],
  },
  gift_box: {
    name: 'gift_box',
    category: 'gift',
    description: 'Wrapped gift box with lid, crossed ribbon and top bow',
    parts: [
      { id: 'box', role: 'primary', shape: 'box', size: [0.22, 0.18, 0.22], pos: [0, 0.09, 0], color: '#f43f5e', roughness: 0.65 },
      { id: 'lid', role: 'primary', shape: 'box', size: [0.236, 0.036, 0.236], pos: [0, 0.192, 0], color: '#e11d48', roughness: 0.6 },
      { id: 'ribbon_x', role: 'accent', shape: 'box', size: [0.242, 0.214, 0.032], pos: [0, 0.107, 0], color: '#facc15', roughness: 0.4 },
      { id: 'ribbon_z', role: 'accent', shape: 'box', size: [0.032, 0.214, 0.242], pos: [0, 0.107, 0], color: '#facc15', roughness: 0.4 },
      { id: 'bow', role: 'accent', shape: 'torus', size: [0.075, 0.018, 0.075], pos: [0, 0.222, 0], color: '#fde047', roughness: 0.35 },
    ],
  },
  briefcase: {
    name: 'briefcase',
    category: 'bag',
    description: 'Structured leather briefcase with handle and metallic clasps',
    parts: [
      { id: 'body', role: 'primary', shape: 'box', size: [0.42, 0.28, 0.11], pos: [0, 0.14, 0], color: '#451a03', roughness: 0.58 },
      { id: 'trim', role: 'primary', shape: 'box', size: [0.426, 0.022, 0.114], pos: [0, 0.22, 0], color: '#78350f', roughness: 0.52 },
      { id: 'handle', role: 'primary', shape: 'torus', size: [0.11, 0.016, 0.04], pos: [0, 0.295, 0], color: '#27272a', roughness: 0.5 },
      { id: 'clasp', role: 'accent', shape: 'box', size: [0.030, 0.036, 0.016], pos: [0.11, 0.22, 0.058], mirror: 'x', color: '#eab308', metalness: 0.8, roughness: 0.25 },
    ],
  },
  trophy: {
    name: 'trophy',
    category: 'award',
    description: 'Golden trophy cup on dark pedestal with side handles',
    parts: [
      { id: 'base', role: 'accent', shape: 'box', size: [0.11, 0.055, 0.11], pos: [0, 0.0275, 0], color: '#1e293b', roughness: 0.45 },
      { id: 'stem', role: 'primary', shape: 'cylinder', size: [0.032, 0.065, 0.032], pos: [0, 0.087, 0], color: '#facc15', metalness: 0.85, roughness: 0.22 },
      { id: 'cup', role: 'primary', shape: 'lathe', profile: [[0.018, 0], [0.068, 0.06], [0.082, 0.13], [0.072, 0.13]], pos: [0, 0.12, 0], color: '#facc15', metalness: 0.88, roughness: 0.2 },
      { id: 'handle', role: 'primary', shape: 'torus', size: [0.058, 0.011, 0.058], pos: [0.084, 0.20, 0], mirror: 'x', color: '#eab308', metalness: 0.85, roughness: 0.22 },
    ],
  },
  warning_sign: {
    name: 'warning_sign',
    category: 'sign',
    description: 'Yellow A-frame floor warning sign with red alert badge',
    parts: [
      { id: 'panel_f', role: 'primary', shape: 'box', size: [0.30, 0.54, 0.018], pos: [0, 0.265, 0.11], rot: [-16, 0, 0], color: '#facc15', roughness: 0.55 },
      { id: 'panel_b', role: 'primary', shape: 'box', size: [0.30, 0.54, 0.018], pos: [0, 0.265, -0.11], rot: [16, 0, 0], color: '#eab308', roughness: 0.55 },
      { id: 'badge', role: 'accent', shape: 'cylinder', size: [0.095, 0.008, 0.095], pos: [0, 0.31, 0.115], rot: [74, 0, 0], color: '#dc2626', roughness: 0.5 },
    ],
  },
  medicine_bottle: {
    name: 'medicine_bottle',
    category: 'medical',
    description: 'Amber pharmacy pill bottle with white safety cap and label',
    parts: [
      { id: 'bottle', role: 'primary', shape: 'cylinder', size: [0.054, 0.088, 0.054], pos: [0, 0.044, 0], color: '#d97706', roughness: 0.25, opacity: 0.85 },
      { id: 'label', role: 'accent', shape: 'cylinder', size: [0.056, 0.052, 0.056], pos: [0, 0.044, 0], color: '#f8fafc', roughness: 0.75 },
      { id: 'cap', shape: 'cylinder', size: [0.062, 0.022, 0.062], pos: [0, 0.099, 0], color: '#f1f5f9', roughness: 0.45 },
    ],
  },
});

export function listBuiltinPropPresets() {
  return Object.values(PROP_PRESETS).map((p) => {
    const primary = p.parts.find((pt) => pt.role === 'primary') || p.parts[0];
    const accent = p.parts.find((pt) => pt.role === 'accent') || null;
    return {
      name: p.name,
      category: p.category,
      description: p.description,
      partCount: p.parts.length,
      defaultColor: primary?.color || '#cbd5e1',
      defaultAccentColor: accent?.color || null,
      source: 'builtin',
    };
  });
}

function scalePart(part, scale) {
  const out = { ...part };
  delete out.role;
  if (scale === 1) return out;
  if (Array.isArray(out.size)) out.size = out.size.map((v) => +(v * scale).toFixed(4));
  if (Array.isArray(out.pos)) out.pos = out.pos.map((v) => +(v * scale).toFixed(4));
  if (Array.isArray(out.position)) out.position = out.position.map((v) => +(v * scale).toFixed(4));
  if (Array.isArray(out.profile)) out.profile = out.profile.map(([r, y]) => [+(r * scale).toFixed(4), +(y * scale).toFixed(4)]);
  if (Array.isArray(out.points)) out.points = out.points.map(([x, y]) => [+(x * scale).toFixed(4), +(y * scale).toFixed(4)]);
  if (out.depth !== undefined) out.depth = +(out.depth * scale).toFixed(4);
  if (out.repeat?.step) {
    out.repeat = { ...out.repeat, step: out.repeat.step.map((v) => +(v * scale).toFixed(4)) };
  }
  return out;
}

export function applyRecipeOverrides(baseRecipe, opts = {}) {
  const rawScale = opts.scale !== undefined ? Number(opts.scale) : 1;
  const scale = Number.isFinite(rawScale) && rawScale > 0 ? Math.max(0.1, Math.min(10, rawScale)) : 1;
  const hasPrimaryTag = (baseRecipe.parts || []).some((p) => p.role === 'primary');

  const parts = (baseRecipe.parts || []).map((rawPart, idx) => {
    const cloned = scalePart(rawPart, scale);
    const isPrimary = rawPart.role === 'primary' || (!hasPrimaryTag && idx === 0);
    const isAccent = rawPart.role === 'accent';
    if (opts.color && isPrimary) cloned.color = opts.color;
    if (opts.accentColor && isAccent) cloned.color = opts.accentColor;
    return cloned;
  });

  return {
    name: String(opts.name || baseRecipe.name || 'custom_prop'),
    ground: opts.ground !== undefined ? opts.ground : baseRecipe.ground,
    centerXZ: opts.centerXZ !== undefined ? opts.centerXZ : baseRecipe.centerXZ,
    parts,
  };
}

/**
 * Resolve a built-in preset name or { preset, color?, accentColor?, scale? } into a full prop_recipe object.
 */
export function resolvePropPreset(spec) {
  const isStr = typeof spec === 'string';
  const presetName = String(isStr ? spec : spec?.preset || '').trim();
  const base = PROP_PRESETS[presetName];
  if (!base) {
    throw new Error(`Unknown prop preset "${presetName}". Available: ${Object.keys(PROP_PRESETS).join(', ')}`);
  }
  if (isStr) return applyRecipeOverrides(base, { name: presetName });
  return applyRecipeOverrides(base, {
    name: spec.name || presetName,
    color: spec.color,
    accentColor: spec.accentColor,
    scale: spec.scale,
    ground: spec.ground,
    centerXZ: spec.centerXZ,
  });
}
