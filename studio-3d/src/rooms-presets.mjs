// 7 Reusable Storytime 3D Room Presets (6 Interiors + 1 Exterior Street)
// Seeded automatically into /home/azy/Musique/2d/what-if-app/data/rooms-3d/<name>.json
import fs from 'node:fs';
import path from 'node:path';
import { CLASSROOM_RECIPE, BEDROOM_RECIPE } from './rooms.js';
import { ROOM_PALETTES, ROOM_PALETTE_NAMES, listRoomPalettes, resolveRoomPalette, resolveRoomShell } from './room-palettes.js';

export { ROOM_PALETTES, ROOM_PALETTE_NAMES, listRoomPalettes, resolveRoomPalette, resolveRoomShell };

export const LIVING_ROOM_RECIPE = {
  name: 'living_room',
  description: 'Salon familial chaleureux : canapé, table basse, fauteuil, meuble TV + écran plat, lampe arc, plantes, buffet.',
  size: [5.4, 4.6],
  height: 2.95,
  shell: {
    type: 'interior',
    wallColor: '#F2ECE4',
    accentColor: '#D6DFD8',
    accentWall: 'north',
    wallPattern: 'panels',
    floorColor: '#C9AA84',
    floorPattern: 'wood_planks',
    trimColor: '#7E6349',
    ceilingLight: 'pendant',
    windowWall: 'east',
  },
  items: [
    // North wall: TV media unit + TV + framed art + floor plant
    { id: 'media_unit', asset: 'low-media-unit-645e61', role: 'surface', againstWall: 'north', align: 'center', margin: 0.05 },
    { id: 'tv', asset: 'flat-screen-television-97b1f3', onSurfaceOf: 'media_unit', dx: 0, dz: -0.04 },
    { id: 'plant_nw', asset: 'floor-houseplant-8fad17', againstWall: 'north', align: 'left', offset: 0.12, margin: 0.06 },
    { id: 'floor_lamp', asset: 'arc-floor-lamp-fa0b5f', againstWall: 'north', align: 'right', offset: -0.18, margin: 0.10 },

    // Center living seating area
    { id: 'rug', asset: 'area-rug-5c56e2', isFloorFlat: true, x: 0.0, y: 0.0, z: 0.35, rotY: 0 },
    { id: 'sofa', asset: 'sofa-9c0e7e', role: 'seat', x: 0.0, z: 1.25, rotY: Math.PI },
    { id: 'coffee_table', asset: 'coffee-table-acc698', role: 'surface', x: 0.0, z: 0.15, rotY: 0 },
    { id: 'armchair', asset: 'lounge-armchair-5a72ca', role: 'seat', x: 1.65, z: 0.35, rotY: -Math.PI / 2 + 0.25 },

    // West & South walls: sideboard + art + entrance door
    { id: 'sideboard', asset: 'sideboard-dd343b', role: 'surface', againstWall: 'west', align: 'south', offset: -0.25, margin: 0.05 },
    { id: 'wall_art', asset: 'framed-wall-art-d2c8a2', againstWall: 'west', align: 'south', offset: -0.65, margin: 0.01, isWallFixture: true, mountY: 1.48 },
    { id: 'door', asset: 'school-door-set-2523aa', role: 'door', againstWall: 'south', align: 'right', offset: -0.15, margin: 0.01 },
  ],
};

export const OFFICE_RECIPE = {
  name: 'office',
  description: 'Bureau moderne / cabinet : bureau + écran + clavier/souris + tasse, chaise ergonomique, fauteuil visiteur, bibliothèque, caisson, écran mural.',
  size: [4.8, 4.2],
  height: 2.75,
  shell: {
    type: 'interior',
    wallColor: '#E8ECF0',
    accentColor: '#CAD5E2',
    accentWall: 'north',
    wallPattern: 'stripes',
    floorColor: '#B8B4AC',
    floorPattern: 'carpet',
    trimColor: '#5B6472',
    ceilingLight: 'fluorescent',
    windowWall: 'east',
  },
  items: [
    // North wall: Bookcase + Meeting display + Plant
    { id: 'bookcase', asset: 'alcove-bookcase-83894d', againstWall: 'north', align: 'left', offset: 0.10, margin: 0.05 },
    { id: 'wall_display', asset: 'meeting-room-display-fddfc3', againstWall: 'north', align: 'center', offset: 0.45, margin: 0.01, isWallFixture: true, mountY: 1.32 },
    { id: 'plant', asset: 'floor-houseplant-8fad17', againstWall: 'north', align: 'right', offset: -0.12, margin: 0.08 },

    // Executive desk in center-west facing +Z / room
    { id: 'desk', asset: 'office-desk-021eb3', role: 'surface', x: -0.45, z: -0.15, rotY: 0 },
    { id: 'office_chair', asset: 'office-chair-7c9874', role: 'seat', x: -0.45, z: -0.95, rotY: 0 },
    { id: 'monitor', asset: 'desk-monitor-32cfce', onSurfaceOf: 'desk', dx: 0.0, dz: 0.14, rotY: Math.PI },
    { id: 'keyboard', asset: 'desk-keyboard-6cd4d9', onSurfaceOf: 'desk', dx: 0.0, dz: -0.10, rotY: Math.PI },
    { id: 'mouse', asset: 'desk-mouse-2c7d42', onSurfaceOf: 'desk', dx: -0.34, dz: -0.10, rotY: Math.PI },
    { id: 'mug', asset: 'office-mug-8afee0', onSurfaceOf: 'desk', dx: 0.45, dz: -0.06, rotY: 0.3 },

    // Filing cabinet + visitor armchair + door
    { id: 'filing_cabinet', asset: 'filing-cabinet-f8a251', againstWall: 'west', align: 'south', offset: -0.25, margin: 0.05 },
    { id: 'visitor_chair', asset: 'lounge-armchair-5a72ca', role: 'seat', x: 0.85, z: 0.95, rotY: Math.PI - 0.35 },
    { id: 'door', asset: 'school-door-set-2523aa', role: 'door', againstWall: 'south', align: 'left', offset: 0.25, margin: 0.01 },
  ],
};

export const CORRIDOR_RECIPE = {
  name: 'corridor',
  description: 'Couloir de lycée / bâtiment : portes de classes, casiers métalliques, panneau d affichage, horloge, banc, poubelle.',
  size: [6.4, 2.8],
  height: 3.10,
  shell: {
    type: 'interior',
    wallColor: '#E2E9E0',
    accentColor: '#BACBB8',
    wallPattern: 'wainscot',
    floorColor: '#D4CCB8',
    floorPattern: 'checker_tile',
    trimColor: '#6B7268',
    ceilingLight: 'fluorescent',
    windowWall: 'east',
  },
  items: [
    // North wall: Door 1 + Lockers 1 + Display board + Clock + Lockers 2 + Door 2
    { id: 'door', asset: 'school-door-set-2523aa', role: 'door', againstWall: 'north', align: 'left', offset: 0.20, margin: 0.01 },
    { id: 'lockers_1', asset: 'locker-bank-1784b8', role: 'door', nextTo: 'door', side: 'right', gap: 0.30 },
    { id: 'display_board', asset: 'wall-display-board-626293', againstWall: 'north', align: 'center', offset: 0.40, margin: 0.01, isWallFixture: true },
    { id: 'clock', asset: 'wall-clock-0c555c', againstWall: 'north', align: 'right', offset: -1.45, margin: 0.01, isWallFixture: true },
    { id: 'door_2', asset: 'school-door-set-2523aa', role: 'door', againstWall: 'north', align: 'right', offset: -0.20, margin: 0.01 },

    // South wall: Bench + Bin + Plant
    { id: 'bench', asset: 'station-bench-5f56b4', role: 'seat', againstWall: 'south', align: 'center', offset: -0.55, margin: 0.06 },
    { id: 'bin', asset: 'wastepaper-bin-8f76b5', againstWall: 'south', align: 'left', offset: 0.40, margin: 0.06 },
    { id: 'plant', asset: 'floor-houseplant-8fad17', againstWall: 'south', align: 'right', offset: -0.35, margin: 0.06 },
  ],
};

export const CAFE_RECIPE = {
  name: 'cafe',
  description: 'Café / salon de thé chaleureux : comptoir service, machine espresso, vitrine pâtisserie, ardoise menu, 2 tables café, olivier en pot.',
  size: [5.6, 4.8],
  height: 3.15,
  shell: {
    type: 'interior',
    wallColor: '#F5EAD9',
    accentColor: '#DFC5A6',
    accentWall: 'north',
    wallPattern: 'wainscot',
    floorColor: '#B8926A',
    floorPattern: 'wood_planks',
    trimColor: '#6D4F36',
    ceilingLight: 'pendant',
    windowWall: 'east',
  },
  items: [
    // North wall: Service counter + Pastry display + Espresso + Menu board
    { id: 'counter', asset: 'service-counter-module-3072ff', role: 'surface', againstWall: 'north', align: 'left', offset: 0.45, margin: 0.35 },
    { id: 'pastry_case', asset: 'pastry-display-case-8bcce5', role: 'surface', nextTo: 'counter', side: 'right', gap: 0.14 },
    { id: 'espresso', asset: 'espresso-machine-a2db84', onSurfaceOf: 'counter', dx: -0.35, dz: 0.0 },
    { id: 'cup_counter', asset: 'takeaway-coffee-cup-1fd6dd', onSurfaceOf: 'counter', dx: 0.45, dz: 0.08 },
    { id: 'menu_board', asset: 'chalkboard-menu-board-a24d9d', againstWall: 'north', align: 'center', offset: -0.40, margin: 0.01, isWallFixture: true, mountY: 1.38 },

    // Seating zone: 2 cafe table sets + potted olive tree + entrance door
    { id: 'table_1', asset: 'cafe-table-set-1868d1', role: 'seat', x: -1.25, z: 0.95, rotY: 0 },
    { id: 'table_2', asset: 'cafe-table-set-1868d1', role: 'seat', x: 1.15, z: 0.95, rotY: 0 },
    { id: 'herb_pot', asset: 'table-herb-pot-3c0cf4', onSurfaceOf: 'table_1', dx: 0, dz: 0 },
    { id: 'olive_tree', asset: 'potted-olive-tree-7eee05', againstWall: 'east', align: 'north', offset: 0.10, margin: 0.08 },
    { id: 'door', asset: 'school-door-set-2523aa', role: 'door', againstWall: 'south', align: 'right', offset: -0.20, margin: 0.01 },
  ],
};

export const STREET_RECIPE = {
  name: 'street',
  description: 'Rue / trottoir extérieur résidentiel : haies, banc public, lampadaires, jeunes arbres, poubelle, trottoir & chaussée (sans murs fermés).',
  size: [9.4, 6.4],
  height: 14.0,
  shell: {
    type: 'exterior',
    floorColor: '#8CA37A',
    sidewalkColor: '#CFCAC0',
    roadColor: '#525864',
  },
  items: [
    // North backdrop: Clipped hedges
    { id: 'hedge_l', asset: 'clipped-boundary-hedge-run-c9027b', againstWall: 'north', align: 'left', offset: 0.15, margin: 0.08 },
    { id: 'hedge_r', asset: 'clipped-boundary-hedge-run-c9027b', againstWall: 'north', align: 'right', offset: -0.15, margin: 0.08 },

    // Sidewalk furniture: Bench, litter bin, street lamps, saplings (all cleanly spaced!)
    { id: 'bench', asset: 'station-bench-5f56b4', role: 'seat', x: 0.0, z: -1.45, rotY: 0 },
    { id: 'litter_bin', asset: 'seafront-litter-bin-2e001f', x: 1.45, z: -1.45, rotY: 0 },
    { id: 'lamp_l', asset: 'campus-lamp-post-579291', x: -1.75, z: 0.05, rotY: 0 },
    { id: 'lamp_r', asset: 'campus-lamp-post-579291', x: 1.75, z: 0.05, rotY: 0 },
    { id: 'tree_l', asset: 'staked-street-sapling-51ffb4', x: -3.55, z: -0.95, rotY: 0.4 },
    { id: 'tree_r', asset: 'staked-street-sapling-51ffb4', x: 3.55, z: -0.95, rotY: -0.5 },
  ],
};

export const ROOM_PRESETS = {
  classroom: {
    ...CLASSROOM_RECIPE,
    description: 'Salle de classe de lycée : tableau, bureau prof, 4 tables élèves + chaises, casiers, porte, globe, horloge.',
    shell: { type: 'interior', ...CLASSROOM_RECIPE.shell },
  },
  bedroom: {
    ...BEDROOM_RECIPE,
    description: 'Chambre ado / familiale : lit + couette, chevet + lampe, armoire, bureau + PC + chaise, bibliothèque, lampadaire.',
    shell: { type: 'interior', ...BEDROOM_RECIPE.shell },
  },
  living_room: LIVING_ROOM_RECIPE,
  office: OFFICE_RECIPE,
  corridor: CORRIDOR_RECIPE,
  cafe: CAFE_RECIPE,
  street: STREET_RECIPE,
};

/** Minimum number of placed items for a room to be saved/reused as a set. */
export const MIN_ROOM_ITEMS = 3;

export function isPresetRoom(name) {
  return Object.hasOwn(ROOM_PRESETS, String(name || ''));
}

/**
 * Seed the shared library and REPAIR built-in presets. Presets are owned by this
 * file: agents used to overwrite them through studio3d_save_room (bedroom went from
 * 16 items to 2, corridor from 8 to 0) and every later episode inherited an empty
 * set. A preset file that differs from the code is moved to .backup/ and rewritten.
 * Returns the names of repaired presets.
 */
export function seedRoomsLibrary(roomsLibDir) {
  fs.mkdirSync(roomsLibDir, { recursive: true });
  const repaired = [];
  for (const [name, recipe] of Object.entries(ROOM_PRESETS)) {
    const fp = path.join(roomsLibDir, `${name}.json`);
    const canonical = JSON.stringify(recipe, null, 2);
    if (!fs.existsSync(fp)) {
      fs.writeFileSync(fp, canonical, 'utf8');
      continue;
    }
    let current = null;
    try {
      current = JSON.stringify(JSON.parse(fs.readFileSync(fp, 'utf8')), null, 2);
    } catch {
      /* unreadable → repair */
    }
    if (current === canonical) continue;
    const backupDir = path.join(roomsLibDir, '.backup');
    fs.mkdirSync(backupDir, { recursive: true });
    fs.copyFileSync(fp, path.join(backupDir, `${name}.${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
    fs.writeFileSync(fp, canonical, 'utf8');
    repaired.push(name);
  }
  return repaired;
}

export function loadRoomRecipe(nameOrObj, roomsLibDir) {
  if (nameOrObj && typeof nameOrObj === 'object') {
    // Allow shorthand preset + palette override: { preset: 'living_room', palette: 'petrol_ochre', name?: 'living_room' }
    if (typeof nameOrObj.preset === 'string' && !Array.isArray(nameOrObj.items)) {
      const base = loadRoomRecipe(nameOrObj.preset, roomsLibDir);
      const nextShell = resolveRoomShell(
        { ...base, shell: { ...(base.shell || {}), ...(nameOrObj.shell || {}) } },
        { palette: nameOrObj.palette ?? nameOrObj.shell?.palette, paletteOverridesShell: true }
      );
      return {
        ...base,
        ...(nameOrObj.name ? { name: nameOrObj.name } : {}),
        ...(nameOrObj.description ? { description: nameOrObj.description } : {}),
        ...(nameOrObj.palette !== undefined ? { palette: nameOrObj.palette } : {}),
        shell: nextShell,
      };
    }
    return nameOrObj;
  }
  const name = String(nameOrObj || '').trim();
  // Built-in presets always come from code, never from a (possibly corrupted) file.
  if (ROOM_PRESETS[name]) return ROOM_PRESETS[name];
  if (roomsLibDir) {
    const fp = path.join(roomsLibDir, `${name}.json`);
    if (fs.existsSync(fp)) return JSON.parse(fs.readFileSync(fp, 'utf8'));
  }
  if (ROOM_PRESETS[name]) return ROOM_PRESETS[name];
  throw new Error(`Unknown room "${name}" (not found in ${roomsLibDir || 'presets'})`);
}
