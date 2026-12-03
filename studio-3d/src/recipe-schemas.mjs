// Typed JSON Schemas for the agent-facing room/prop recipe tools.
//
// These are the contracts the LLM sees. Before they existed, `recipe` was a bare
// `{ type: 'object' }` and models guessed placement keys (`pos`, `center`,
// `position`, `at`) that the layout solver silently ignored, stacking every item at
// the origin. `additionalProperties: false` turns those guesses into an immediate,
// named validation error instead of an opaque collision dump.
//
// src/tools/studio3d-schemas.ts must mirror this file exactly
// (enforced by test/studio3d-recipe-schemas.test.mjs).

const vec3 = (description) => ({ type: 'array', items: { type: 'number' }, description });
const hex = (description) => ({ type: 'string', description: `${description} (#rrggbb).` });

export const ROOM_ITEM_SCHEMA = {
  type: 'object',
  description:
    'One placed object. Pick exactly ONE placement mode: againstWall (+align/offset/margin/mountY), nextTo (+side/gap), inFrontOf (+facing/gap/latOffset), onSurfaceOf (+dx/dz), or free x/z. There is NO pos/center/position key.',
  properties: {
    id: { type: 'string', description: 'Unique snake_case id inside the room (referenced by nextTo/inFrontOf/onSurfaceOf, seats, camera focus).' },
    asset: { type: 'string', description: 'Polyfork asset id from studio3d_search_polyfork / get_kit (e.g. "sofa-9c0e7e"), or "prop_recipe" with params.' },
    role: { type: 'string', description: 'seat | bed | surface | door | prop (seat/bed/surface/door are protected from auto-relocation).' },
    params: { type: 'object', description: 'Asset params; for asset "prop_recipe": { preset: "<name>", color?, accentColor?, scale? }.' },
    againstWall: { type: 'string', enum: ['north', 'south', 'east', 'west'], description: 'Snap flush to a wall, facing into the room.' },
    align: { type: 'string', enum: ['left', 'center', 'right', 'north', 'south'], description: 'Position along the wall: left/center/right on north/south walls, north/center/south on east/west walls.' },
    offset: { type: 'number', description: 'Metres to slide along the wall from the align point.' },
    margin: { type: 'number', description: 'Gap to the wall in metres (default 0.04).' },
    mountY: { type: 'number', description: 'Height in metres of the object bottom for wall-mounted fixtures.' },
    nextTo: { type: 'string', description: 'id of an item placed EARLIER in items[]; places this one beside it.' },
    side: { type: 'string', enum: ['left', 'right'], description: 'Side for nextTo (default right).' },
    gap: { type: 'number', description: 'Metres between this item and its nextTo/inFrontOf reference.' },
    inFrontOf: { type: 'string', description: 'id of an item placed EARLIER in items[]; places this one in front of it (e.g. chair in front of desk).' },
    facing: { type: 'string', enum: ['toward', 'away'], description: 'For inFrontOf: face the reference (default) or face away from it.' },
    latOffset: { type: 'number', description: 'Lateral metres for inFrontOf.' },
    onSurfaceOf: { type: 'string', description: 'id of a table/counter/desk placed EARLIER; puts this object on its top.' },
    dx: { type: 'number', description: 'Local X offset on the surface in metres (clamped inside the top).' },
    dz: { type: 'number', description: 'Local Z offset on the surface in metres (clamped inside the top).' },
    x: { type: 'number', description: 'Free placement: X in metres, room spans [-width/2, +width/2].' },
    z: { type: 'number', description: 'Free placement: Z in metres, room spans [-depth/2, +depth/2] (north wall is -Z).' },
    y: { type: 'number', description: 'Free placement height override in metres (default: on the floor).' },
    rotY: { type: 'number', description: 'Yaw in RADIANS (1.5708 = 90°, 3.1416 = 180°). Never degrees.' },
    dynamic: { type: 'boolean', description: 'Physics-simulated object (falls/rolls).' },
    spawnFrame: { type: 'integer', description: 'Frame at which a dynamic object starts simulating.' },
    linvel: vec3('Initial linear velocity [x, y, z] m/s for dynamic objects.'),
    angvel: vec3('Initial angular velocity [x, y, z] rad/s for dynamic objects.'),
    isFloorFlat: { type: 'boolean', description: 'Rug/mat: excluded from floor collisions.' },
    isWallFixture: { type: 'boolean', description: 'Frame/clock/shelf on a wall: excluded from floor collisions.' },
    interactive: { type: 'boolean', description: 'Protect from auto-relocation because actors interact with it.' },
    graspable: { type: 'boolean', description: 'Can be picked up; kept within hand reach of its surface edge.' },
    tintColor: hex('Optional palette override tint for this item'),
    keepOriginalColor: { type: 'boolean', description: 'Opt out of room palette fabric/accent tinting on this item.' },
  },
  required: ['id', 'asset'],
  additionalProperties: false,
};

export const ROOM_RECIPE_SCHEMA = {
  type: 'object',
  description:
    'Declarative room. Example: { name: "salon_modeste", size: [5.4, 4.6], palette: "petrol_ochre", shell: { type: "interior" }, items: [ { id: "sofa", asset: "sofa-9c0e7e", role: "seat", againstWall: "north", align: "center" }, { id: "coffee_table", asset: "<table-asset>", role: "surface", inFrontOf: "sofa", gap: 0.35 }, { id: "mug", asset: "prop_recipe", params: { preset: "coffee_cup" }, onSurfaceOf: "coffee_table", dx: 0.1 } ] }',
  properties: {
    name: { type: 'string', description: 'Lowercase slug (a-z, 0-9, _ , -).' },
    description: { type: 'string', description: 'What the place looks like.' },
    size: { type: 'array', items: { type: 'number' }, description: '[width, depth] in metres (interior rooms are typically 4-7 m).' },
    height: { type: 'number', description: 'Ceiling height in metres (default 2.85 interior).' },
    palette: {
      description:
        'Location colour palette: named preset (mediterranean_terracotta | nordic_slate | sage_walnut | petrol_ochre | burgundy_charcoal | lavender_cream | urban_concrete_mustard | coastal_indigo | bistro_forest | sunrise_apricot) OR explicit object { wallColor?, floorColor?, accentColor?, fabricColor?, trimColor?, ceilingColor?, accentWall? }. Explicit shell.<color> fields override palette defaults.',
    },
    shell: {
      type: 'object',
      description: '{ type: "interior"|"exterior", palette?, wallColor?, accentColor?, accentWall?, wallPattern?, floorColor?, floorPattern?, trimColor?, ceilingColor?, fabricColor?, ceilingLight?, windowWall? }',
      properties: {
        type: { type: 'string', enum: ['interior', 'exterior'] },
        palette: { description: 'Optional location colour palette preset name or { wallColor, floorColor, accentColor, fabricColor, trimColor }.' },
        wallColor: hex('Main wall colour'),
        accentColor: hex('Accent wall / secondary pattern colour'),
        accentWall: { type: 'string', enum: ['north', 'south', 'east', 'west'] },
        wallPattern: { type: 'string', enum: ['plain', 'wainscot', 'stripes', 'panels', 'tile', 'checker_tile'] },
        floorColor: hex('Floor colour'),
        floorPattern: { type: 'string', enum: ['plain', 'wood_planks', 'tile', 'checker_tile', 'carpet'] },
        trimColor: hex('Baseboard & window trim colour'),
        ceilingColor: hex('Ceiling colour'),
        fabricColor: hex('Soft-furniture & textile tint colour (sofas, rugs, beds, cushions)'),
        ceilingLight: { type: 'string', enum: ['pendant', 'fluorescent', 'none'] },
        windowWall: { type: 'string', enum: ['north', 'south', 'east', 'west', 'none'] },
      },
      required: ['type'],
    },
    items: { type: 'array', items: ROOM_ITEM_SCHEMA, description: 'Placed objects, in dependency order (references must point to earlier items).' },
    interactions: { type: 'object', description: 'Optional { walkCorridors, cameraZones, handovers, graspables, seating } contracts.' },
  },
  required: ['name', 'size', 'shell', 'items'],
  additionalProperties: false,
};

export const PROP_PART_SCHEMA = {
  type: 'object',
  description:
    'One primitive. Dimensions ALWAYS go in size: [x, y, z] metres (a sphere of radius r is size [2r, 2r, 2r]; a cylinder of radius r and height h is size [2r, h, 2r]). There is NO radius/height/scale key.',
  properties: {
    id: { type: 'string' },
    name: { type: 'string', description: 'Optional human label.' },
    role: { type: 'string', description: '"primary" marks the part tinted by color overrides.' },
    shape: { type: 'string', enum: ['box', 'cylinder', 'sphere', 'blob', 'capsule', 'torus', 'ring', 'lathe', 'extrude'] },
    size: vec3('[x, y, z] extents in metres, each >= 0.004 (required except lathe/extrude).'),
    profile: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'lathe only: >= 2 [radius, y] pairs.' },
    points: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'extrude only: >= 3 [x, y] pairs.' },
    depth: { type: 'number', description: 'extrude only: thickness in metres.' },
    bevel: { type: 'boolean' },
    pos: vec3('[x, y, z] offset in metres from the prop origin (alias: position).'),
    position: vec3('Alias of pos.'),
    rot: vec3('[x, y, z] rotation in DEGREES (props use degrees; rooms use radians).'),
    rotation: vec3('Alias of rot (degrees).'),
    color: hex('Base color'),
    emissive: hex('Glow color'),
    emissiveIntensity: { type: 'number' },
    roughness: { type: 'number', description: '0.05-1.' },
    metalness: { type: 'number', description: '0-1.' },
    opacity: { type: 'number', description: '0.05-1.' },
    taper: { type: 'number', description: '-0.9..0.9 narrowing toward the top.' },
    repeat: {
      type: 'object',
      description: '{ count: 1-24, step?: [x,y,z] metres, rotStepDeg?: [x,y,z] degrees }',
      properties: {
        count: { type: 'integer' },
        step: vec3('Offset between copies in metres.'),
        rotStepDeg: vec3('Rotation between copies in degrees.'),
      },
      required: ['count'],
      additionalProperties: false,
    },
    mirror: { type: 'string', enum: ['x', 'z'], description: 'Also emit a mirrored copy across this axis.' },
  },
  required: ['shape'],
  additionalProperties: false,
};

export const PROP_RECIPE_SCHEMA = {
  type: 'object',
  description:
    'Procedural prop, built from up to 48 primitives. Example (mug): { parts: [ { shape: "cylinder", size: [0.08, 0.1, 0.08], pos: [0, 0.05, 0], color: "#f1f5f9", role: "primary" }, { shape: "torus", size: [0.06, 0.012, 0.06], pos: [0.05, 0.05, 0], color: "#f1f5f9" } ] }',
  properties: {
    name: { type: 'string' },
    description: { type: 'string' },
    category: { type: 'string' },
    parts: { type: 'array', items: PROP_PART_SCHEMA },
    ground: { type: 'boolean', description: 'Rest the lowest point on y = 0 (default true).' },
    centerXZ: { type: 'boolean', description: 'Center the footprint on the origin (default true).' },
  },
  required: ['parts'],
  additionalProperties: false,
};

export const CAMERA_SCHEMA = {
  type: 'object',
  description:
    'Cut camera contract. Supports actor presets (establishing|wide|medium|close|deep|ots|pov), characterless B-roll presets (detail|top|phone), explicit viewpoints (view: front|reverse|profile|back|three_quarter), named room sub-zones/items (zone), foreground depth blur (foreground|fg), and object inserts (focus).',
  properties: {
    cam: {
      type: 'string',
      enum: ['establishing', 'wide', 'medium', 'close', 'deep', 'ots', 'pov', 'detail', 'top', 'phone'],
      description: 'Shot scale / preset. Use "detail" for macro B-roll on a prop/room feature, "top" for vertical overhead/tabletop shots, and "phone" for full-frame smartphone shots (works even when actors[] is empty).',
    },
    on: { type: 'string', description: 'Actor ID to frame.' },
    over: { type: 'string', description: 'Foreground shoulder actor ID for ots.' },
    side: { type: 'string', enum: ['left', 'right'], description: 'Camera side along the 180-degree action line (and left/right side for profile).' },
    angle: { type: 'string', enum: ['low', 'level', 'high'], description: 'Camera vertical angle.' },
    view: {
      type: 'string',
      enum: ['front', 'reverse', 'profile', 'back', 'three_quarter'],
      description: 'Explicit viewpoint relative to actor facing: front (straight-on), three_quarter (classic 3/4), profile (90 deg side), reverse (counter-shot from partner side or opposite 180 deg over-shoulder), back (behind actor looking into scene).',
    },
    zone: {
      type: 'string',
      description: 'Named room sub-zone or furniture/piece id ("window", "door", "sofa", "table", "bed", "desk", "kitchen", "clock", "north", "corner_nw", or any room item/piece id).',
    },
    move: {
      type: 'string',
      enum: ['push', 'pull', 'pan', 'whip', 'snap', 'still'],
      description: 'Camera motion. Vary across cuts: max 55% on any single move, never 3 identical moves in a row.',
    },
    lensMm: { type: 'number', description: 'Focal length in mm (10-300, e.g. 24, 35, 50, 85).' },
    height: { type: 'number', description: 'Optional overhead height in metres for cam: "top".' },
    foreground: {
      type: 'string',
      enum: ['doorframe', 'plant', 'shoulder', 'lamp', 'curtain', 'chair', 'auto', 'none'],
      description: 'Soft-blurred 2.5D foreground depth element with parallax.',
    },
    fg: {
      type: 'string',
      enum: ['doorframe', 'plant', 'shoulder', 'lamp', 'curtain', 'chair', 'auto', 'none'],
      description: 'Shorthand alias for foreground.',
    },
    focus: {
      type: 'object',
      description: 'Object inserts only (frame people with cam/on/side/angle/view): { type: "prop", id, offset? } | { type: "point", point: [x,y,z], offset? } | { type: "handover", offset? }.',
    },
    group: {
      description: 'Group framing: wide/establishing/deep frame every actor automatically; true forces it on medium; array picks specific actor ids; false forces single framing on camera.on.',
    },
    subjects: { type: 'array', items: { type: 'string' }, description: 'Explicit actor/prop ids held together in frame.' },
    beats: { type: 'array', items: { type: 'object' }, description: 'Word-anchored mid-shot reframings: [{ atWord|atSec, cut?, cam?, on?, angle?, view?, zone?, move?, shake? }].' },
  },
};
