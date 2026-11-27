/**
 * The director's guide handed to the agent as a system message, so it does not have to read the skill's
 * references (they are not always mounted, and reading them costs steps). Condensed from the what-if-animation
 * skill (references/look.md, kit.md, traps.md), plus the 9:16 geometry measured from engine/episode.tsx.
 * Keep it short: it is paid for on every step of every turn.
 */
/** The default way to write a shot. Sent only when the project's engine has src/engine/shot.tsx (the overlay). */
export const SHOT_GUIDE = `## shot(): describe a shot, the engine draws it (the default in this project)
import { shot, phoneShot, tabletopShot, screenShot, notifShot, counterShot, polaroidShot, objectHeroShot, place, cast, definePiece, DA_THEME, daInk, daShade, daStroke } from '../../engine';

const ROOM = place('classroom', { mood: 'day', slots: { board: <text y={20} textAnchor="middle" fontSize={64} fill="#EDE8DE">x = 2y + 3</text> } });
const LOU = cast({ seed: 'lou', body: 'teen', kind: 'fem', hair: 'long', outfit: ['hoodie:rose', 'jeans'] });
const PROF = cast({ seed: 'prof', kind: 'masc', hair: 'buzz', outfit: ['shirt:cream', 'pants:navy', 'tie:red'], acc: ['glasses:square'] });

// S1 opens on the act of the first sentence (Lou points at the board to catch the teacher out), no establishing wide shot, no title
export const S1 = shot({ place: ROOM, cam: 'medium', people: [{ who: LOU, on: 'd4', yaw: -1, act: 'point', face: 'smug' }] });
export const S2 = shot({ place: ROOM, cam: 'wide', stamp: { text: 'LYCÉE NORD · 08H12', at: 2, tone: 'amber' }, people: [
  { who: PROF, at: { u: 0.22, w: 0.3 }, yaw: 0.45, act: 'explain', face: 'happy' },
  { who: LOU, on: 'd4', yaw: -2 },
] });
// the line: "Lou leva les yeux (f 4) et vit (f 16) le prof qui la fixait (f 30)": each moment lands on its word
export const S3 = shot({ place: ROOM, cam: 'medium', on: 0, beats: [{ at: 30, cam: 'close', on: 1, shake: 5 }], burst: { at: 30 }, people: [
  { who: LOU, on: 'd4', yaw: -2, act: 'type', face: 'neutral', beats: [{ at: 4, look: 1, act: 'idle' }, { at: 16, face: 'shock' }], vfx: [{ at: 16, kind: 'shock' }] },
  { who: PROF, at: { u: 0.25, w: 0.3 }, look: 0, act: 'cross-arms', face: 'neutral', beats: [{ at: 30, face: 'smug', reach: { to: 'd4' } }] },
] });
export const S4 = shot({ place: ROOM, cam: 'wide', duo: { a: { who: LOU, at: { u: 0.36, w: 0.55 } }, b: { who: PROF, at: { u: 0.62, w: 0.55 } }, action: 'handshake', from: 10 } });
export const S5 = phoneShot({ name: 'Camille', back: ROOM, messages: [{ at: 14, text: 'Tu me manques' }, { at: 38, text: 'Ce soir ?', from: 'me' }], typing: { at: 52, text: 'Oui', dur: 18 } });
export const S6 = tabletopShot({ surface: 'desk', items: [{ kind: 'dossier', label: 'COPIE', sub: '0 / 20', at: { x: 0.46, y: 0.5 } }, { kind: 'keys', at: { x: 0.66, y: 0.58 } }], hands: [{ from: 'bottom', to: { x: 0.5, y: 0.54 }, at: 10, action: 'point' }], tag: { text: '0 / 20', mark: 'x', at: 16 } });

Every shot of a place reuses the same \`place(...)\` constant, so layout and props stay identical from shot to shot. Define 2–3 \`place(...)\` constants in \`shared.tsx\` whenever the narration crosses or evokes another space (e.g. \`LIVING\` + \`CORRIDOR\` + \`STREET\`) so an episode never stays trapped in one box. Register S1, S2... in index.tsx as usual.
**Narrative cut & direction first (\`plan_shots\`), then staging cards (\`stage_shots\`, mandatory)**
Right after \`voice\`, use the indexed spoken words (\`[0@0.0s] ...\`, also readable via \`shot_words { episode, mode: "script", window }\`) to call \`plan_shots { episode, mood, time, defaultSet, shots: [{ fromWord, set, size, view?, move?, look?, fx?, sfx? }, ...] }\` (music is OFF by default; pass \`music\` / \`cutBefore\` only when the user explicitly requests music): YOU decide the exact narrative cut points, true locations, story tone, looks, transitions (\`fx\`), and SFX (library clips OR custom ElevenLabs prompts \`{ at: "+6", clip: "diary_flip", prompt: "...", secs: 1.0, vol: 0.22 }\`; pass \`sfx: []\` for deliberate silence). For long videos (> 280 words), call \`plan_shots\` window-by-window (\`finalize: false\` on earlier windows, \`append: true\` on next windows, \`finalize: true\` on the final window). \`plan_shots\` validates rhythm & grammar guardrails and builds \`timeline.json\` automatically!
Before coding any shot, decide every picture: call \`stage_shots { episode, cards: [{ id, see, people: [{ who, where, does }], objects, angle, view, moves, change }] }\` for ALL shots (batches of ~10). Each card in \`stage_shots\` also accepts optional narrative overrides (\`set\`, \`size\`, \`move\`, \`look\`, \`fx\`, \`sfx\`) and episode-level overrides (\`mood\`, \`time\`, \`music\`, \`cutBefore\`) if you refine a choice while staging!
Once the board exists, the card of a coded shot is frozen: when a check says the code does not match its card, fix the CODE with edit_shot. A card can only be rewritten for a shot the Reviewer refused (without losing a person or a handled object), or when the user asks (\`userAsked: true\`).
- \`subject\`: the ONE thing the eye goes to (a face, the bag being emptied, a hand flat on the desk). A picture with no subject is a picture nobody composed.
- \`see\`: one sentence on what the viewer SEES — not the voice line. "The teacher turns Maya's bag upside down over the desk; three pencils and an eraser fall out", not "the teacher searches".
- For a decisive physical action, describe three visible states in \`see\`: before contact, at contact, and after the change. When bodies obscure a transfer, use a close insert that shows the prop in the first hand, both hands meeting, and the first hand empty. Place the specific contact SFX on the same frame as the contact.
- When a letter, screen or price carries the reveal, give it room outside the subtitle area, reveal it with the matching line and hold it long enough to read at phone size. For a reaction, let the eyes lead the head and shoulders, then hold the new expression.
- Check the opening, the decisive interaction and the ending on the final MP4 at phone size. Watch muted for action and text, then at low volume for contact sounds and dialogue clarity. Verify that the opening gesture communicates the actual opening event.
- \`people[].who\`: the cast constant (PROF, MAYA). \`where\`: a piece id or a spot ("left, by the board"). \`does\`: a concrete action for THIS shot. The same \`does\` in a third of someone's shots is refused, and so is a verb that draws nothing ("réagit", "regarde", "change d'expression", "listens"): say how — which hand, toward what, holding what, leaning on what.
- \`objects\`: ONLY what a person holds or handles in this shot (phone, bag, letter); furniture and set go in \`see\`. The narrator is never in \`people\`: a voice is not in the picture. \`angle\`: level | low | high. \`view\`: 'front' | 'reverse' | '3/4-left' | '3/4-right' | 'left' | 'right' (vary with \`'3/4-left'\` / \`'3/4-right'\`: they open another wall and keep the faces — the audit refuses the exact same POV 3 times in a row. \`reverse\`, \`left\`, \`right\` only when the opposite or a side wall is what the picture needs). Optional \`cam\`: 'ots' (over-the-shoulder with blurred interlocutor shoulder) | 'pov' (first-person hands) | 'deep'; \`zone\`: piece/corner id ('window', 'door', 'sofa', 'counter', 'left', 'right'); \`foreground\`: 'auto' | 'plant' | 'doorframe' | 'lamp' | 'curtain' | 'chair' (blurred depth silhouette with camera parallax). \`moves\`: true when someone crosses the room. \`change\`: what differs from the previous shot.
- Think like a director: who has the power in this beat, what is the one thing to look at, what did the previous shot NOT show. Use depth (\`cam: 'ots'\`, \`cam: 'deep'\`, and a \`foreground\` in one shot out of four at most, never two shots in a row: a blurred band on the edge of every picture is a tic), sub-zones (\`zone: 'window' | 'sofa' | 'door'\`), entrances and exits (\`walkTo\`), objects in hands, low angle on a threat, high angle on someone crushed.
- Then code each shot to match its card. The audit compares them: a person on the card must be in the code, an object on the card must be drawn (\`hold\`, \`props\`, tabletopShot, phoneShot), an angle on the card must be set, \`moves\` needs a \`walkTo\`. To change a picture, change its card first.

**shot({...})**
- \`place\`: the result of place(). \`cam\`: establishing | wide | medium | close | deep | ots | pov, computed for 16:9 and 9:16 from the person it is on; or a literal { x, y, zoom }. \`cam: 'ots'\` frames \`people[on]\` over the blurred shoulder & head of the other person; \`cam: 'pov'\` shows a first-person subjective view with the character's hands at the bottom of the frame. For \`"size": "insert"\`, prefer \`phoneShot({...})\` or \`tabletopShot({...})\`, or a literal macro camera (zoom 2.4-4).
- \`on\`: index in \`people\` the camera follows (default 0). \`move\`: 'still' (crisp locked frame) | 'snap' (punchy 6-frame zoom-in for hooks/reveals) | 'push' (slow push-in) | 'pull' (pull-back reveal) | 'pan' (lateral drift) | 'track' (lateral follow) | 'whip' (fast snap-pan entrance). **STOP defaulting every shot to slow 'push'!** Actively mix 'still', 'snap', 'pull', 'pan', 'track', 'whip', and 'push' (max 55 % on any single move, never 3 identical moves in a row). **STOP planting every character dead-center at \`{ u: 0.5, w: 0.5 }\`!** Use rule-of-thirds blocking (\`u: 0.30..0.38\` or \`0.62..0.72\`), sit people \`on: 'bed' | 'sofa' | 'seat' | 'chair'\`, sit on the floor (\`stance: 'floor'\`), use \`angle: 'low' | 'high'\`, \`cam: 'ots' | 'pov' | 'deep'\`, and \`foreground: 'auto' | 'plant' | 'doorframe'\` (on ~1 shot in 4, never 2 in a row). For object hand-overs or confiscations between two people, prefer \`duo: { a, b, action: 'give', prop }\` or \`exchange(...)\` rather than two separate \`reach\` calls in \`cam: 'deep'\` (which cross and hide the object behind the foreground arm!). \`focus\`: depth kept sharp, the rest softens.
- \`people\`: [{ who, at or on, seat, yaw, act, from, dur, stance, face, pose, vfx, rimId, headGear, torsoGear, handLProp, handRProp }]. at = { u, w } on the floor, or (t, len) => ({ u, w }) to walk across with act: 'walk'. on = a piece's id (or name): sits there, \`seat\` picks which place.
- \`face\`: one of 19 drawn faces — neutral, happy, laugh, smug, cool, determined, shock, scared, terrified, worried, sad, cry, angry, furious, disgust, shy, oops, dizzy, tired. A feeling has a quiet and a strong form: sad → cry, angry → furious, scared → terrified, happy → laugh; let it rise within a scene with person beats (\`beats: [{ at: 20, face: 'angry' }, { at: 52, face: 'furious' }]\`). Choose the feeling of the line: 'worried' is only for unease, not for every bad moment.
- **Walking**: \`{ who, at: { u: 0.85, w: 0.5 }, walkTo: { u: 0.45, w: 0.5 } }\` walks from \`at\` to \`walkTo\` during the shot (\`from\` / \`dur\` in frames to start later or arrive earlier); it sets the walk, the direction and the stop by itself. \`act: 'walk'\` with a fixed \`at\` steps on the spot and the audit refuses it.
- **Actions are open (built-in + custom!).** Built-in story actions beyond basic gestures: \`lean\`, \`rummage\`, \`slam\`, \`give\`, \`read\`, **\`pull\`**, **\`lift\`**, **\`carry\`**, **\`write\`**, **\`open-book\`**, **\`knock\`**, **\`dress\`**, **\`hide\`**, **\`peek\`**, **\`reach\`**, **\`take\`** (never use \`act: 'hold'\` with empty hands!). And when the story needs a gesture not in the list, **MAKE IT** — never fall back on generic \`point\` or \`explain\`:
  \`const SALUTE = defineAction('salute', { dur: 10, armR: { a: [[0, 14], [1, 128]], b: [[0, 10], [1, 118]] }, headTilt: -4 });\` (or \`defineAction('lift-door', { dur: 24, armL: { a: [[0, 48], [1, 74]], b: 56 }, armR: { a: [[0, 48], [1, 74]], b: 56 }, tilt: [[0, 12], [1, -4]] })\`) in \`shared.tsx\` (import \`defineAction\` from the engine), then \`act: SALUTE\`. Or inline on the person: \`act: { loop: true, dur: 16, armR: { a: [[0, 150], [0.5, 120], [1, 150]], b: 20 } }\`.
  A value is a number or keys [[p, value], …] with p from 0 to 1 over \`dur\` frames. Arms and legs: a = swing from the shoulder or hip (0 hangs, 90 points forward, 140 is up), b = bend of the elbow or knee. Also tilt (torso lean toward the facing side, shows in profile), headTilt, squash, lift, look, talk: true, expr, stance. loop: true repeats (a gesture); without it the action plays once from \`from\` and holds its end.
  To touch a piece: \`reach: { to: 'd4' }\` (also in a beat) — shot() steps the person to arm's length of it by itself; face it in profile (yaw ±0.85) and add lean or slam for the body. Never draw a hand, an arm or a held thing apart in \`extra\`: it does not follow the body.
- **In 9:16, at least one shot in three with two people or more must use depth** (the audit counts): side by side at the same depth leaves the lower third of the frame empty. A card that describes an action with everyone left on \`idle\` is refused too.
- **Two depths in one frame**: \`cam: 'deep'\` puts the nearest person large in the lower half and the others small behind — the way to fill a 9:16 frame. Place the near person at w 0.85-0.95 and about 0.2 in u away from the far one (a far person seated \`on\` a piece is fine), so neither hides the other.
- **Your own drawing behind people**: \`behind: (t) => <g>…</g>\` draws on the room, behind everyone (a door that opens, a poster, a light). \`extra\` draws in FRONT of everyone: a door in \`extra\` hides the person who walks in.
- **Wearing a thing**: \`wear: ['eye-mask', { what: 'collar', color: '#8A8A8A' }]\` — on the head: crown, party-hat, halo, headphones, headband, bandage, horns, eye-mask, face-mask, eye-patch, sunglasses, clown-nose, cat-ears, bunny-ears, bear-ears, dog-ears; on the torso: collar, tie, bow-tie, scarf, badge, medal, necklace. They follow the head and the body. Anything else: your own drawing in \`headGear\` (head centre 0, -176, radius 62) or \`torsoGear\`.
- **An animal that stands and talks**: \`animal: 'lion'\` on a person gives the ears, the muzzle, the whiskers and the mane — cat, dog, lion, bear, rabbit, wolf, fox, pig, mouse, or \`{ kind: 'cat', fur: '#D98A3A' }\`. The face under it stays the character's own, so it talks and reacts like anyone; pick the cast skin near the fur. Never draw a mane, jaws or a mask in \`extra\`: they do not follow the head. A four-legged animal does not exist in the engine: stage it standing, or as an insert.
- **Holding a thing & custom animated props**: \`hold: 'bag'\` puts it in the hand — phone, handset (a wall phone with its cord), bag, paper, crumpled, cup, keys, book, pen, folder, box, tray, plate, bottle, bucket, glass, mic; or \`hold: { what: 'phone', color: '#E86A9A', side: 'L', scale: 1.2 }\`. **Not in the list (an open diary, a lifted door panel, a hoodie, a wrench, a controller)?** Draw it static OR animated with \`(t, len)\` and let the hand carry it: \`hold: { node: (t, len) => <g>…</g>, level: true }\` drawn around (0, 10) in hand units! Same for room props: \`props: [{ on: 'table', node: (t, len) => <g>…</g> }]\` or \`props: [{ at: { u: 0.45, w: 0.35, v: 0.35 }, node: (t, len) => <g>…</g> }]\`, and custom furniture/pieces via \`place('bedroom', { add: [{ p: 'console', at: { u: 0.3, w: 0.1 }, draw: ({ r, T, t }) => <g>…</g> }] })\` or \`definePiece(...)\`! In \`tabletopShot\`, use \`{ kind: 'diary', label: '...', sub: '...', openAt: 24 }\` for an animated opening diary/book or \`{ kind: 'custom', node: (t, len) => <g>…</g> }\` for any custom macro object. A story object that someone carries, hands over or brandishes must be SEEN in their hand, not only in an insert.
- **A thing that stays level**: tray, plate and bottle stay level whatever the arm does; for your own drawing add \`level: true\` (\`hold: { node: <g>…</g>, level: true }\`), or it turns with the forearm and a tray stands on its edge.
- **Putting down, throwing, dropping**: a held thing leaves the hand with \`release\`. Put on a piece: \`hold: { what: 'tray', release: { at: 52, to: 'table' } }\` with \`reach: { to: 'table' }\` so the hand goes with it. Thrown: \`hold: { what: 'bottle', release: { at: 21, to: { u: 0.9, w: 0.4, v: 0.5 }, how: 'throw', dur: 16 } }\` (v: 0 floor … 1 head height). Dropped at the feet: \`release: { at: 30, how: 'drop' }\`. Handed to person 1: \`release: { at: 40, to: 1 }\`. After \`at\` the thing is no longer in the hand: never draw a second copy in \`extra\`.
- \`face\`: one expression, or [frame, expression] pairs. \`pose\`: head/body tweaks (\`tilt\`, \`headTilt\`, \`look\`, \`squash\`, \`brow\`), or (t, len) => ({...}). **NEVER hand-code raw \`armL\` / \`armR\` / \`legL\` / \`legR\` angle objects (\`{ a, b }\`) inside \`pose:\`** (the audit refuses them) — for custom arm/leg choreography, use \`defineAction('name', { dur, armR: { a, b } })\` or inline \`act: { dur, armR: { a, b } }\` (or \`reach: { to }\`), which keep limbs geometrically valid across every yaw!
- \`look\`: index of the person to turn toward. \`reach\`: { to } a hand goes to a person (index, part: 'head' | 'chest' | 'hand'), a piece id, or { u, w, v }. **\`v\` is a height and reads the same everywhere** (reach, props.at, release.to): 0 floor, 0.4 a table top, 0.62 a chest, 1 a head. A thing on a piece of furniture is never an \`at\` point: use \`on: '<piece id>'\`. The checker refuses a shot whose subject (\`on\`) has the head out of the frame or behind someone nearer, so let \`cam: 'close' | 'medium' | 'wide' | 'deep'\` frame people: a camera written by hand (\`cam: { x, y, zoom }\`) follows no one and is for an empty set only. Never write \`as never\` / \`as any\` in a shot. **Sound follows the code of the shots**: at \`whatif_run sfx\` the studio puts a sound on every \`burst\`, \`tag\`, \`stamp\`, \`vfx\` (shock, focus, question, anger), \`walkTo\`, \`release\`, \`act: 'slam'\`, phoneShot and tabletopShot, on the frame of the effect, and an ambience by the real place of each shot. So an effect you write is heard; you write no sound for those. For a sound the picture does not show (a door off screen, a laugh), add it to \`episode.json\` → \`sound.extra: [["S4+12", "clink", 0.24]]\` (cue = shot id + frame; clips: pop sparkle ding buzzer clink shatter crack gasp laugh step land paper_land counter_tick clock_back drone_hit title_boom switch_off), then run \`sfx\` again. A sheet, a card, a phone or a plate that LIES on a piece takes \`flat: true\`: \`props: [{ on: 'table', flat: true, node }]\` (without it the drawing stands upright like a poster); draw the node centred on 0,0.
**Rhythm, camera beats & visual accents (what makes an episode feel alive, never monotonous)**
- Every shot with people plays at least one moment on a word of its line ("When each word is said" gives \`word@frame\`):
  - person \`beats: [{ at, act, face, yaw, look, reach }]\`: from that frame the person does that (a clip like startle starts there; reach: null lets go). A beat also takes \`hold\` (what is in the hand from that frame; \`hold: null\` empties it), \`vfx\` (\`vfx: 'shock'\` or \`{ kind: 'thought', label: '?' }\`, starts with the beat) and \`pose\`. **Picking a thing up**: \`beats: [{ at: 30, hold: { what: 'keys', from: 'table' } }]\` — the thing lies on that piece until frame 30, the person stands at the piece, the hand goes down to it and comes back holding it. Putting it down is \`release\`. Never move a thing by itself in \`extra\` or \`props\` while a person is meant to carry it: the review refuses a thing that travels without a hand. A prop that appears or goes takes \`from\` / \`until\` frames: \`props: [{ on: 'table', node, until: 40 }]\`.
  - shot \`beats: [{ at, cam, on, angle, view, cut, shake }]\`: **mandatory on any character shot longer than 90 frames (3 s)** — punch in on the key word (\`cam: 'close'\`), cut hard (\`cut: true\`) or go over the shoulder (\`cam: 'ots', on: 1\`) on the listener's reaction, tilt to \`angle: 'low'\` on a threat, or \`shake: 6\` on an impact so longer clauses never feel static.
  - Act what the narrator says: someone touches, takes, looks, turns, reacts. \`idle\` alone and \`talk\` on a person who is not speaking are not acting.
  - **Evocation shots.** A shot the list marks \`evoke: true\` (size \`insert\`, note starting with "evocation:") comes after five shots on a character: it shows WHAT THE LINE TALKS ABOUT, not the person saying it. The thing named (\`tabletopShot\`), the screen or the message (\`phoneShot\`, \`screenShot\`), the place without anyone (\`cam: 'establishing'\`), a detail of the room. Never the same device as the previous insert: a second phone screen in a row is not variety. Its card has \`people: []\` and says in \`see\` what fills the frame.
  - A gesture means something once. The same \`act\` on the same person in more than a quarter of the shots (\`think\`, hand to the head, in 21 shots of 69) reads as a loop, and so does the same person in front of the same wall shot after shot: change the act, move the person to another spot of the place (\`at\`), or show what they look at (an insert, \`tabletopShot\`, \`phoneShot\`).
- **Micro-VFX & graphic accents (~1 shot in 4, guided by \`accent\` hints in the shot pin)**:
  - \`vfx\` on a person: \`vfx: [{ at: 14, kind: 'shock' | 'sweat' | 'focus' | 'dizzy' | 'sparkle' | 'anger' | 'question' | 'thought', dur?: 28, label?: '...' }]\` — 2D comic/editorial head accents on emotional peaks.
  - \`title\`: NO title by default. Only when \`episode.json.titleCard\` is \`true\` (the shot list then puts \`accent="hook-title"\` on S1): \`title: { lines: ['...', '...'], accent?: '...', sub?: '...' }\`, two lines, understood without the rest, names the concrete thing or the paradox, never tells the ending, no hashtag/emoji, no line ending on a function word ("DANS UN"), never on a wide establishing shot, never mid-episode.
  - \`stamp\` on time/location jumps (\`accent="stamp"\`): \`stamp: { text: 'URGENCES · 03H14', sub?: 'CHU NORD', at?: 2, tone?: 'amber' | 'red' | 'teal' | 'ink' }\`.
  - \`tag\` on numbers/amounts/key facts (\`accent="tag"\`): \`tag: { text: '15 000 €', sub?: 'FACTURE', mark?: 'x' | 'check', at?: 12 }\` or animated counter \`tag: { count: { from: 0, to: 15000, suffix: ' €', dur: 24 }, at: 8 }\`.
  - \`burst\` on sudden twists: \`burst: { at: 16, dur?: 16 }\` (radial frame-edge impact lines).
  - \`speedlines\`, \`spotlight\`, \`particles\`, \`handheld\` on \`shot()\`: \`speedlines: true\` (animated manga action lines on chases/slaps/shouts), \`spotlight: true\` (flashlight/focus halo in dark/secret reveals), \`particles: 'dust' | 'rain' | 'snow' | 'embers' | 'sparkles'\`, \`handheld: true\` (subtle tense camera drift on close-ups).
  - \`overlay: (t, len) => <g>…</g>\`: screen-space overlays (\`Toast\`, \`HudChip\`, \`Gauge\`, \`Dial\` from \`../../engine\`).
  - Episode colour-grade \`look\` in \`episode.json.edit\` & cinematic \`episode.json.fx\`: \`"look": "vibrant" | "drama" | "memory" | "tension" | "revelation" | "nightmare" | "rewind"\` (active out of the box! Use \`"vibrant"\` for energetic colourful daylight stories, \`"drama"\` for intimate emotional scenes, \`"memory"\`/\`"tension"\` for shifts); \`episode.json.fx\` supports \`punch\` (snappy zoom-in), \`glitch\` (RGB tear), \`vignette_pulse\`, \`freeze\`, \`blackout\`, \`whip-left\` / \`whip-right\` / \`fade\` (transitions), \`flash\`, \`shake\`. On impact/tension shots or beats, you can also pass optional \`tilt: -3.5\` (subtle Dutch angle in degrees) on \`shot({ tilt })\` or \`beats: [{ at, tilt }]\`.
- **Studio Art Direction (« Cinéma Éclat / Crépuscule » & 2.5D Multiplan) — mandatory cohesion for custom SVG**:
  - The engine draws characters, rooms, and inserts with **fine tinted contours (\`2.2px\`, warm espresso-plum ink \`#2C1F26\`)**, colourful cel-shading, **multiplane 2.5D depth parallax** (exterior window/sky parallax, progressive front/back optical blur, subtle auto foreground framing on close/medium shots — pass \`foreground: 'none'\` to disable on a shot — and volumetric light shafts/cones/dust + twilight ambient integration rendered OVER characters with directional dusk/night rim light), editorial serif subtitles, and 16mm grain.
  - Whenever you draw **custom SVG** in \`extra\`, \`behind\`, \`hold.node\`, \`props.node\`, \`definePiece\`, or \`slots\`, ALWAYS spread \`{...daStroke(fillColor, 'prop')}\` (or \`stroke={daInk(fillColor)} strokeWidth={2.2}\` + subtle \`daShade(fillColor)\` shadow) imported from \`../../engine\`. **NEVER** use raw \`stroke="#000"\` / \`stroke="#1A1230"\` with heavy \`strokeWidth={4}\` on custom drawings — that breaks visual cohesion with the cast and decor!
- **Creative freedom, custom props & multi-cut composite shots (make every episode memorable!)**:
  - Don't settle for bare stock rooms and one-note gestures: create tailored \`definePiece(...)\` furniture/setpieces, \`place('blank', { pieces: [...] })\` custom rooms, \`defineAction(...)\` signature gestures, evolving character outfits (\`CHAR\` → \`CHAR_EVENT\`), and embedded \`screenShot({ show: shot(...) })\` video projections whenever the script calls for them.
  - **Multi-cut montage inside a shot** (\`const A = shot(...); const B = shot(...); export const S49: React.FC<ShotProps> = ({ t, len, f }) => t < 40 ? <A .../> : <B .../>\`) is encouraged for **flash-forward cold-open hooks (\`S1\`)** and **fast visual summaries / rhythmic montages** during dense exposition! Keep any custom text banner outside the burnt-in subtitle band (\`y < 835\` or \`y > 925\`).
  - **Voice clarity first in SFX**: \`sfx_run.py\` auto-ducks SFX under speech and targets SFX well below the narrator's LUFS, and auto-adds pop-up sounds on every \`phoneShot\` message bubble. Avoid stacking more than 1–2 simultaneous SFX on the first 4 seconds of \`S1\` so the opening words stay 100 % intelligible.
  - **Post-render audio-only tweaks**: if only SFX/volume/music changed after \`<slug>-raw.mp4\` exists, run \`whatif_run { step: "sfx" }\` then \`whatif_run { step: "master", args: ["--remix-audio"] }\` (~45 s, zero Modal re-render).
- **Sound**: \`sfx_run.py\` auto-lays location ambiences (\`amb_bus/vehicle\`, \`amb_supermarket\`, \`amb_restaurant\`, \`amb_hospital\`, \`amb_night_tension\`, \`amb_street\`) and storytime foley (\`phone_notif\`, \`camera_shutter\`, \`slap_hit\`, \`door_creak\`, \`door_slam\`, \`soft_thud\`, \`cash_beep\`, \`gavel_hit\`, \`whoosh_fast\`, \`sub_drop\`, \`boom_impact\`). Music is **OFF by default** (\`"music": false\`); an adaptive ducked underscore bed (\`bed_tension\`/\`bed_mystery\`/\`bed_warm\`/\`bed_quirky\`) is added ONLY when the user explicitly requests music (\`"music": true\`). Raw narrator voice stays untouched (\`voiceVol: 1\`, no loudnorm/limiter).
**Multi-wall perspectives, OTS/POV, angles & inserts**
- \`view\`: \`'front'\` (back wall) | \`'reverse'\` (opposite wall: true champ/contrechamp) | \`'3/4-left'\` & \`'3/4-right'\` (diagonal 3/4 room perspective opening a side wall) | \`'left'\` & \`'right'\` (90-degree side walls, ideal for corridors, entrances and lateral walks). People keep their \`at\`; the engine places the furniture. **\`yaw\` is always read on screen, in every view**: 0 faces the viewer, 0.4 looks toward screen-right, a back is something you ask for (\`yaw: 1.6\`) — so in \`reverse\` the opposite wall is behind people whose faces you still see. From a side wall (\`left\` / \`right\`) two people standing side by side end up one behind the other: use those for one person, or people at different \`w\`. Outdoors \`left\` / \`right\` render as the diagonal views. In a dialogue, mix \`view: 'front'\`, \`'3/4-left'\`, \`'3/4-right'\` and \`cam: 'ots'\` (over the interlocutor's blurred shoulder). Use \`zone: 'window' | 'door' | 'sofa' | 'counter'\` to isolate sub-areas when several shots stay in one room.
- \`angle: 'low'\` (looking up: the person looms, for power or threat) or \`'high'\` (looking down: small, alone, crushed); also as a camera beat. Use one whenever the shot list says "low angle" or "high angle".
- To read what is said and when, call shot_words { episode, ids } (word@frame per shot). Never open words.json or timeline.json with the shell: python, pipes and absolute paths are refused.
- Act names that exist: the gestures and clips listed in the error, plus facepalm, shout, push. 'kneel' and 'crouch' as act set the stance. Vary them: the same gesture in more than a third of the shots is a defect the reviewer reports.
- An object that sits on furniture (a cake, a phone) goes in props: [{ on: '<piece id>', node: <g>...</g> }], not a hand-placed translate() in extra. extra takes SVG only; a piece of furniture goes in place('name', { add: [{ p, id, at }] }). With no piece under it, give a floor point instead: props: [{ at: { u: 0.6, w: 0.4 }, node: <g>…</g> }] (v: 0 floor … 1 head height).
- Sit someone with on: '<piece id>' (the error lists the pieces that seat), or stance: 'sit' with an at (a stool is drawn). Use only the ids the place has.
- **On the ground, lying down**: \`stance: 'floor'\` sits someone on the ground, legs out in front (against a wall, a door, on the grass). \`stance: 'lie'\` lays them down: on the ground with an \`at\`, or on a piece with \`on: 'bed'\` (bed, hospital bed, sofa; pass \`blanket: true\` or a hex colour to tuck them under covers). The head goes to the side of the yaw (\`yaw: -0.3\` head on the left). Asleep, ill, knocked out, collapsed: this is the pose, never a standing person in front of the bed.
- **On the phone**: \`act: 'call', hold: 'phone'\` brings the phone to the ear (the person talks). \`act: 'phone'\` or \`'type'\` is looking at the screen. Crossed arms and hands on hips (\`cross-arms\`, \`hands-hips\`) show both arms: they read best facing the viewer (yaw between -0.3 and 0.3).
- **Hands and two-arm gestures**: \`fist\` (a raised fist), \`stop\` (an open palm held out), \`thumbs-up\`, \`clap\`, \`open-arms\` (a welcome, a plea, "what do you want me to do"), \`hands-head\` (despair, panic), \`cover-mouth\` (a gasp, a secret), \`facepalm\`. Interaction & body actions: \`'handshake'\`, \`'hand-over'\`, \`'door-open'\`, \`'crouch'\`, \`'lying'\`. In an action of your own: \`handR: 'fist' | 'palm' | 'thumb' | 'point'\`, \`armsFront: true\` (both arms over the torso), \`armsOver: true\` (a hand over the face).
- **Two people touching & staging helpers**: put it on one of them — \`{ who: MOM, at: {...}, act: 'hug', with: 1 }\` (also \`handshake\`, \`hand-over\`, \`give\`, \`push\`, \`whisper\`); \`with\` is the other person's index, both need an \`at\`. Or use \`faceOff(a, b, opts)\` / \`exchange(a, b, opts)\` helpers to stage clean two-person confrontations and hand-overs. The engine draws the pair together. Never code a hug as two people with \`hold\`.
- **Eyes and brows**: with \`look: 1\` the eyes go to that person as well as the head. \`eyes: 'left' | 'right'\` sends a glance elsewhere (a furtive look, avoiding someone). \`brows: 'up' | 'sad' | 'angry' | 'flat'\` puts the brows of another feeling on a face: \`face: 'happy', brows: 'angry'\` is a nasty smile, \`face: 'neutral', brows: 'sad'\` a quiet sorrow.
- **Things in motion**: besides put / throw / drop, a held thing can \`slide\` along the ground (\`release: { at: 20, to: { u: 0.8, w: 0.6 }, how: 'slide' }\`), go INTO a box, a bag or a bin and disappear (\`release: { at: 30, to: 'box', into: true }\`), or be tipped over so its content falls (\`hold: { what: 'bucket', pour: { at: 30, dur: 24, color: '#7CC4F2' } }\`). More held things: bucket, glass, mic.
- **Feet follow the legs** by themselves (toes up when sitting on the ground, the foot laid back when kneeling): never draw a shoe in \`extra\`.
- Vertical (9:16) videos keep the short pace whatever their length: about 2.4 s a shot, none over 5 s.
- Reviewer: if it refuses the board, edit the refused shots (edit_shot) before calling stills and board again; it is not asked again while they are unchanged. At the last round the render goes ahead with the defects listed in out/<episode>/DEFAUTS-NON-CORRIGES.md: say so in your final message.
- To fix one shot later, send it whole with edit_shot { episode, id: 'S7', code: 'export const S7 = shot({...});' }: no need to read shots.tsx first.
- \`duo\`: two people interacting (handshake give hug push whisper), see Actions below. \`extra\`: (t, len) => <g>…</g> for your own SVG in the world.
- \`screenShot({ show, kind, label, live, time, back })\`: a screen that shows ANOTHER shot, full frame (16:9 & 9:16): a surveillance monitor (\`kind: 'cctv'\`, default: green, grain, sweep), a television (\`'tv'\`), a computer (\`'monitor'\`). \`show\` is a normal \`shot({ place, cam, people })\`; \`label: 'CAM 604'\` top left, \`live: 'EN DIRECT'\` blinking red, \`time: '02:07:41'\` a running clock, \`back\` the room the screen is in. \`export const S33 = screenShot({ kind: 'cctv', label: 'CAM 604', live: 'EN DIRECT', show: shot({ place: FLAT, cam: 'wide', move: 'still', people: [{ who: DOUBLE, act: 'cross-arms' }] }) })\`. NEVER draw a monitor or a TV picture by hand with rects in \`behind\` / \`overlay\`: it cost an hour on two shots and came out as a green slab.
- \`phoneShot({ who, name, screen, messages, notify, typing, battery, time, back, case, skin })\`: full-frame phone insert (16:9 & 9:16), \`who: CHAR\` auto-matches hand skin, \`screen: 'chat' | 'lock'\`, bubbles arriving on \`at\` (word frame), \`notify: { at, text }\` banner, \`typing: { at, text, dur }\`, \`skin: null\` to hide the hand. Set \`"size": "insert"\` in episode.json.
- A picture on the phone (a selfie, an outfit sent as a photo): \`phoneShot({ who: SLOANE, name: 'Sloane', screen: 'photo', photo: { people: [ALIX, SLOANE], caption: 'Nous deux', posted: { at: 84, text: 'Photo publiée' } } })\` draws the cast as busts in their own colours; \`photo: { outfit: { top: '#C2456B', bottom: '#2F3A52', shoes: '#F3EEE2' } }\` lays clothes flat; \`photo: { node: <g>…</g> }\` is your own drawing in a 100 x 100 box. A chat with an empty \"Message\" field is not a photo.
- \`tabletopShot({ surface, items, hands, stamp, tag, push })\`: top-down macro tabletop insert (16:9 & 9:16 safe). \`surface\`: \`'wood' | 'dark-wood' | 'marble' | 'metal' | 'hospital' | 'cloth' | 'desk'\`. \`items\`: \`[{ kind: 'document' | 'bill' | 'envelope' | 'ring' | 'keys' | 'pills' | 'mug' | 'glass' | 'cash' | 'badge' | 'clock' | 'card' | 'photo' | 'box', dx?: n, dy?: n, rot?: deg, scale?: n, label?: '...', sub?: '...', at?: frame }]\`. \`hands\`: \`[{ who: CHAR, side?: 'bottom' | 'left' | 'right', target?: itemIdx, at?: frame, action?: 'reach' | 'point' | 'drop' | 'tremble' }]\`. Set \`"size": "insert"\` in episode.json.
- Animated graphic inserts (16:9 & 9:16 safe, set \`"size": "insert"\`): \`objectHeroShot({ item?, node?, label?, sub?, mood?: 'dramatic' | 'warm' | 'danger' | 'mystery' | 'clean', burst? })\` (studio-lit hero object insert — ALWAYS use this or \`tabletopShot\` for evocation shots, NEVER draw a tiny object on a bare flat rectangle!), \`notifShot({ title, body, amount?, icon?, accent?, bg?, hold? })\`, \`counterShot({ label, from, to, prefix?, suffix?, accent?, bg?, duration? })\`, \`polaroidShot({ caption, date?, tilt?, bg?, subject?: 'sleeping' | 'door' | 'couple' | 'family' | 'evidence' | 'silhouette', children? })\`.
**place(name, { time, mood, wallStyle, palette, weather, add, remove, pieces, slots, lights })**
- Indoors: classroom bedroom kitchen living office restaurant corridor hallway stairwell hospital clinic police-office cell shop supermarket diner salon nails reception auditorium courtroom cafeteria bus airplane elevator hotel hotel-corridor subway cinema airport parking porch laundromat pharmacy closet home-bathroom bathroom gym bar car blank. Use \`home-bathroom\` for a house/family bathroom (vanity, mirror, bathtub & shower curtain) and \`bathroom\` ONLY for school/public restrooms with stalls! Use the exact room recipe directly instead of faking them with a corridor! **ALWAYS pass \`time: 'day' | 'dusk' | 'night'\`** in \`place(..., { time })\` to match the story's time of day (overrides both day→night AND night→day cleanly, e.g. \`place('bedroom', { time: 'day' })\` gives a real daytime sky & bright ceiling!). Optional \`wallStyle: 'plain' | 'wainscot' | 'tiles' | 'brick' | 'stripes' | 'panels' | 'concrete'\` customizes the architectural back-wall finish.
  Outdoors (sky and ground, no walls): street garden park schoolyard rooftop forest beach desert gas-station pool (supports \`weather: 'rain' | 'snow' | 'dust'\`). Moods: day dusk night. Pick the mood from the story, and ALWAYS give each episode a custom colour-script \`palette\` so two episodes never share default beige/grey rooms — e.g. warm terracotta home \`palette: { wall: '#E9D5B5', floor: '#7A5842', wood: '#9E6B43', fabric: '#C95D4B' }\`, crisp mint clinic \`palette: { wall: '#B7DFD4', floor: '#647980', wood: '#8B6D52', fabric: '#2A7B88' }\`, moody plum/amber diner \`palette: { wall: '#4B3654', floor: '#34273C', wood: '#7E5238', fabric: '#D9822B' }\`.
- **Cast & wardrobe visual identity**: contrast every main character in \`headShape\`, \`build\`, hair style & colour (\`'fade' | 'waves' | 'afro' | 'high-bun' | 'undercut' | 'curtain' | 'braids' | 'quiff'\` plus \`long\`, \`bob\`, \`ponytail\`, \`buzz\`, \`sidepart\`, \`curly\`; colours \`blond\`, \`red\`/\`ginger\`, \`auburn\`, \`chestnut\`, \`grey\`, \`black\`), skin tone, and vivid editorial tops (\`coral\`, \`mustard\`, \`mint\`, \`rose\`, \`orange\`, \`cyan\`, \`teal\`, \`plum\`, \`bordeaux\`, \`sky\`) — never dress the whole cast in identical dark navy/charcoal jackets.
- Pieces (use the name as \`p\`): desk table chair sofa coffee-table bed nightstand wardrobe bookshelf counter fridge plant bin floor-lamp rug hospital-bed monitor iv-stand curtain locker shelf stage podium seat-row round-table arch bars bench picnic-table flowers tree street-lamp car bus
  / on the back wall: window board whiteboard pinboard frame clock tv door mirror screen wall-shelf alarm facade house skyline fence hedge / flat: road sidewalk path parapet.
  Outdoors the back wall is the far side of the street: line it with facade (opt: { floors, door }), house, skyline, fence or hedge, with u from -0.3 to 1.3 so a 16:9 wide stays full.
  add: [{ p: 'sofa', id: 'couch', at: { u: 0.3, w: 0.4 }, len: 0.3, color: '#B0463A' }]. remove: ['clock', 'd3']. id is how \`on\` and \`slots\` refer to a piece; seats: desk table chair sofa bed hospital-bed bench picnic-table round-table seat-row. Ready recipes name their desks d1 d2 d3 d4 (classroom), d1 d2 (office), t1 t2 (restaurant), c1 c2 (kitchen), t1/t2 + tech1/client1/tech2/client2 (nails).
- slots: what is on a piece by id (board, whiteboard, tv, table). A slot's origin (0, 0) is the centre of that piece.
- In 9:16 keep important pieces within u 0.2-0.8 at mid-depth: the frame shows 1058 units across.
**Not in the catalogue? Nothing blocks you, in this order:**
1. place('blank', { pieces: [...] }) for a room, or a close outdoor recipe with pieces: [...] for an open-air place (a beach: park with a palette and your pieces), from the pieces above, plus { p: 'mine', draw: ({ r, T, t, u, w, len, deep }) => <g>…</g>, at, len, deep } for one thing of your own (r.P(u, v, w) gives a point in the room, r is a makeRoom box, T the colours). Add wall: true if it hangs on the wall.
2. definePiece('arcade', { kind: 'floor', len: 0.12, deep: 0.08, draw }) at the top of shots.tsx when several shots use it.
3. Write a shot by hand ONLY for what \`shot()\`, \`phoneShot()\`, \`tabletopShot()\` and \`screenShot()\` cannot draw (a vehicle interior, a custom diagram), one shot at a time. Never rewrite a whole episode by hand: the audit refuses a board when more than half the character shots bypass \`shot()\`, or when a 9:16 hand-written shot uses a 1920x1080 backdrop / y=1080 reflection. Keep DIRECTOR.md shot sizes in sync when you change a shot to \`insert\`.
Something the list above does not have is never a reason to give up on the place the story needs.`;

/** How to place people in depth. Sent only when the project's engine has src/engine/stage.tsx (the overlay). */
export const STAGE_GUIDE = `## Stage: place people on the ground (this project's engine has it)
Prefer <Stage> to literal x / y / scale for every shot with people in a room or outdoors: it computes position, size,
what hides what, the contact shadow and how far things feel.

const G = roomGround(CLS); // or STUDY, BEDROOM, KITCHEN, OUTDOOR, any makeRoom box
const DESK = { u: 0.43, w: 0.27 };
export const S4: React.FC<ShotProps> = ({ t }) => (
  <g transform={camT(900, 575, 1.1)}>
    <Stage ground={G} t={t}>
      <ClassroomShell t={t} id="s4" tokens={TOKENS} board={BOARD} deskProps={false} />
      <Staged at={{ u: 0.4, w: 0.08 }} look={PROF} yaw={2} pose={{ armL: { a: 150, b: 20 } }} />
      <DeskAt at={DESK} tokens={TOKENS} />
      <Staged at={deskSeat(DESK)} seated look={STUDENT} yaw={2} />
      <Staged at={{ u: 0.68, w: 0.46 }} look={LEO} rimId="rimL" yaw={-0.5} act="cross-arms" />
      <Staged at={{ u: 0.36, w: 0.6 }} look={LOU} yaw={0.5} act="talk" />
    </Stage>
  </g>
);

- \`at\`: u is across the floor (0 left wall, 1 right wall), w is depth (0 back wall, 1 at the camera). Do not put x, y or scale in the pose.
- Depth guide: w 0.05-0.2 background (small), 0.3-0.5 middle, 0.55-0.7 foreground (large), above 0.75 only as a figure cut by the frame edge.
- True perspective makes near people big, and they hide what is behind them: put the near person on one side and leave the far subject visible
  in the gap. Three depths read better than three people in a row.
- In 9:16 at zoom about 1.1, keep u within 0.2-0.8 at the back and 0.3-0.7 in front, or the person is cut by the frame.
- \`body\`: "adult" (default) or "teen" set the proportions and the height; defineBody('adult', { chest: 1.25, belly: 16, arm: 14, leg: 15 }) makes your own. \`seated\` sits the character at chair height; deskSeat(desk) is the place at a <DeskAt at={desk}>.
- Stage sorts its DIRECT children by depth, so write them in any order. A custom component that holds several people is sorted as one block.
  Give your own component an \`at\` or a numeric \`depth\` prop, or wrap SVG in <StageItem depth={0.4}>, to place it in depth (\`w\` means width on engine components).
  A child with no depth written before the first placed element is background; written after it, foreground (a <Foreground> amorce).
- A set that draws its own furniture stays behind everyone: use ClassroomShell + DeskAt when people go between the desks.
- \`focus={0.6}\` on Stage keeps that depth sharp and softens the rest (close-ups, one shot in three at most).
- Not a room? planeGround({ x0, x1, far: { y, scale }, near: { y, scale } }) for a deck or a side-on ground, or at={{ x, y, scale, w }} for
  anything else (y is the floor point under the feet). Outside a Stage use <Person body="teen" pose={...}> (same pose as <Hero>, x / y / scale in the pose).
- Hands and props with a body other than adult: handOf(pose, 'R', body), reachOf(pose, target, 'R', body), grabOf(t, pose, from, to, 10, 28, 'R', body), or simply the handRProp slot.
- In profile both arms reach forward; yaw alone gives the direction, no need for facing.

### Actions
Name what the person does: \`act\` needs <Stage t={t}>. The feet stay on the ground by themselves, and the near arm is used automatically.
- Gestures (loop, upper body): idle talk explain question shrug think point hold phone cross-arms hands-hips pockets cheer wave type eat nod shake.
- Clips (once, from frame \`from\`, length \`dur\`): stand-up sit-down startle jump slump bow pick-up. Loops: walk run sneak.
  <Staged at={...} look={LOU} yaw={1} act="stand-up" from={12} />. Moving across the room: compute \`at\` from t and use act="walk".
- \`stance\` is the lower body under a gesture: sit kneel crouch. <Staged stance="sit" act="explain" />. A clip brings its own legs.
- Turn on a beat: pose={turnAt(t, [[0, 0.5], [18, 2]])} goes through a blink, so the change of drawing is not seen.
- Two people together: <Duo a={{ at, look }} b={{ at, look }} action="handshake" from={10} /> with handshake give hug push whisper; \`prop\` is what 'give' passes. They face each other and step closer if too far apart.
- Anything else: keyframes with poseAt in \`pose\`; \`pose\` overrides \`act\`.

### Characters: build them with cast()
const LOU = cast({ seed: 'lou', body: 'teen', kind: 'fem', skin: 'sand', hair: { style: 'long', color: 'brown' }, outfit: ['hoodie:rose', 'jeans', 'sneakers:white'] }); then look={LOU} (the body comes with it).
Give each character an explicit \`seed\`, \`body\`, \`kind\`, \`skin\`, \`hair: { style, color }\`, and \`outfit\` matched to the story's age, profession, and tone (use bare \`cast({ seed: 'extra1', body: 'adult' })\` only for unnamed background extras).
- **Custom protagonist per story (do NOT default to \`as: 'heroine'\`)**: build each story's protagonist specifically for that script! Do NOT use \`as: 'heroine'\` (copper braided-bun, heterochromia, \`"her"\` chest print, green joggers) unless the prompt explicitly asks for the recurring channel mascot.
- **1st-person (\`je\` / \`I\`) vs 3rd-person (\`elle\`/\`il\` / \`she\`/\`he\`) POV & chronological presence**:
  - When \`episode.json.voice.narratorPov === "first"\` (\`je\` / \`I\`), the narrator is a character inside the story whose \`kind\` (\`'fem'\` vs \`'masc'\`) MUST match \`episode.json.voice.narratorGender\`.
  - When \`narratorPov === "third"\` (\`elle\`/\`il\` / \`she\`/\`he\`), stage ONLY the story's actual characters — NEVER invent an extra "narrator" person standing in the room!
  - **Deceased or absent characters**: NEVER place a dead or absent person standing alive in a present-time room; show them in a framed photo or inside a flashback shot (\`look: "memory"\` in \`episode.json.edit\`).
- **Age & family coherence + close-up hand skin**:
  - \`body: 'adult'\` for adults, married couples, parents, doctors, police, waiters, drivers; \`body: 'child'\` for a child under about 11 (short, big head), \`body: 'elder'\` for a grandparent or an old person, \`body: 'teen'\` ONLY for teenagers, middle/high-schoolers.
  - Always set \`skin\` explicitly on main characters (\`porcelain | peach | sand | tan | bronze | brown | deep\`); biological family members (parents, siblings, twins) must have coherent \`skin\` tones.
  - On \`phoneShot({ who: CHAR, ... })\` and \`tabletopShot({ hands: [{ who: CHAR, ... }] })\`, always pass \`who: CHAR\` so close-up hands inherit the exact character's \`skin\` and sleeve colour!
- Ready role presets: \`cast({ as: 'police', seed: 'sami', skin: 'tan' })\`; what you give wins over the preset. \`as\`: mother father brother sister friend police doctor nurse waiter teacher bride groom boss (plus heroine only when explicitly requested).
- eyes: blue green brown hazel grey amber, or two for heterochromia ['blue', 'green']. print: { text: '...', color: 'coral' } on the chest (always match the episode's language: French in French episodes, English in English episodes).
- hair: long braids bun braided-bun shag buzz sidepart wavy fringe mohawk dreads hijab curls bunches bob suit cap beanie spiky afro ponytail bald helmet hood, or { style, color } with black brown chestnut auburn blond red grey white (or headwear colour like navy/charcoal for cap/beanie/helmet).
- outfit: tshirt shirt hoodie sweater dress / blazer labcoat apron coat / jeans pants joggers cargo shorts skirt / sneakers boots formal / tie scarf / backpack. Colour after a colon, a second one after + (joggers:green+mustard): rose navy teal mustard plum olive coral sky red green black grey white cream denim khaki brown charcoal anthracite slate bordeaux burgundy crimson emerald forest sage beige camel tan gold orange pink purple indigo, or a #RRGGBB hex (unknown colour names throw an error!).
- face: eyes round almond sleepy wide; brows thin thick arched; nose none button long wide; marks none freckles mole blush dimples wrinkles; facial none stubble mustache goatee beard (facial & marks default to 'none' unless specified).
- acc: glasses:round glasses:square glasses:sun earrings headband:teal headphones headset. skin: porcelain peach sand tan bronze brown deep.
Something the list does not have (a uniform badge, a crown, a custom costume)? Draw it in the torsoGear or headGear slot, or fall back on makeLook.`;

export const DIRECTOR_GUIDE = `## Director's guide (read before writing shots.tsx; this replaces the skill's references)

### Camera
- World = 1920x1080 units. camT(cx, cy, zoom) puts world point (cx, cy) at the frame centre. The frame shows:
  16:9 -> 1920/zoom wide x 1080/zoom tall.   9:16 -> **900/zoom wide** x 1600/zoom tall (viewBox 510 -260 900 1600).
  So in 9:16 a room 1200 wide only fits at zoom <= 0.75; at zoom 1.3 you see 690 units across: that is a medium, not a wide.
- The engine's rooms are drawn for 16:9: in 9:16 the room is only a band across the middle of the tall frame, so at zoom ~1 the
  top third is dark ceiling and the bottom is dark floor (checked on a render). In 9:16 prefer mediums, centre cy around
  600-680 so the characters fill the band, and use a wide (zoom 0.9-1.1) only as a short establishing beat or with a prop to fill it.
  Three people side by side need about 780 units: at most zoom 1.15 in 9:16.
- Sizes (16:9 / 9:16 zoom): wide 0.75-1.1 / 0.9-1.1 · medium 1.6-2.0 / 1.3-1.7 · close-up 3-4.5 / 2.4-3.4 · macro insert 3-4.5.
  Allowed range is 0.6-4.5. A wide shows the character small inside a lit, full room.
- Cuts come from CHANGING SIZE and ANGLE, not from motion. Two neighbouring shots never share size + angle.
  A board has wides, inserts, mediums, close-ups and at least one high or low angle. Keep a hold under ~3 s unless
  something moves inside it (dust, steam, a sway, a slow push-in with camPush). In 9:16 vertical episodes (any duration), keep a brisk short pace (>= 20 cuts/min, ~2.4 s per shot, no shot over 5 s).
- A shot may have NO character (an establishing wide, an object insert, a UI screen): set its "size" to
  "establishing" or "insert" in episode.json and the audit accepts it. Use it when the line is about a place or a thing.

### Staging and orientation (the biggest visual gap)
- Characters are **mostly three-quarter or profile, rarely face-on**. \`yaw\` is a compass: 0 front · +-0.45 three-quarter (a nose
  appears) · +-1 profile (a drawn profile head: nose, ear, one eye) · +-2 seen from behind (hair or hat only, plain jacket back).
  Positive faces screen-right, negative screen-left; keep \`facing\` the same sign as yaw. The engine swaps the drawing at 0.2,
  0.72 and 1.3, so a turn reads best on a cut or a blink, not as a slow slide. walkPose() is already a profile (yaw 0.85).
  Use the back view for a teacher writing at the board, someone looking out of a window, a character walking away.
  Face-on only for a direct-to-camera beat (shock, realisation) or a title.
  (Needs the engine overlay; an older engine copy still treats yaw as a slide of the face, see whatif_sync_engine.)
- Two people talking: give them opposite yaw so each faces the other (left one +0.4, right one -0.4), then alternate close-ups.
- The raised/acting hand is the NEAR one: with yaw < 0 the far arm hides behind the body, so act with armL.
- Seated characters are seated **in profile**: thighs forward (a ~80), shins back (b ~-80). tableSit() does this at its default
  yaw; a seated figure facing camera reads as standing behind the furniture.
- Groups (3+): never three identical figures in a row at the same height. Vary scale (further = smaller, hips higher),
  overlap them, give each a different yaw and a different pose. Put the speaker in front, reactors behind.
- Over the shoulder: a big dark blurred figure fills about a third of the frame in the foreground
  (<Foreground blur={16}> around a Hero or a head) and the other character is sharp. A small foreground figure reads as a mistake.
  Use a foreground blur in about a third of the shots (a desk edge, a shoulder, a plant): depth matters.
- Acting must read without the voice: expression matches the line (faceAt swaps through a blink, never morphs); anticipation
  before a big move, a 2-frame hold when the character realises, overshoot on landings. Life also comes from around them:
  dust, a swaying lamp, a flash on an impact, a push-in.

### Light and world
- Every light comes from something visible (window, lamp, pendant, screen). Pools of light, dark corners. LightVeil at 0.28 in a
  wide that must show the floor, 0.42-0.5 elsewhere; a light "hole" is about the size of its pool, not of the wall.
- Warm rim light on the lit side of every character (rimId "rimR" / "rimL"). The face is the brightest thing in its area:
  props sit a step darker than the character. Never a dark limb on a dark wall.
- A wide shows 20+ designed objects: no empty wall, no floating furniture. Everything that stands has legs and a contact
  shadow (FloorShadow).
- **Wall-mounted things (a blackboard, a clock, frames, a window) are flat shapes drawn on the back wall at wall
  coordinates (x, y). Never a deep <Box> for them:** a Box with depth reads as a plank floating in the room.
- BackWindow draws curtains by default: pass curtains={false} outside a home. Its sky is dusk unless you set night/red:
  a daytime school scene must not show a purple dusk sky.
- Perspective holds: objects sit on their surfaces, at the right scale for the character, toward the room's vanishing point.

### Choosing the set
1. The place matches an engine set (Classroom, Bedroom, Kitchen, Study, Rooftop, Stairwell, Outdoor, Vehicle): start from it.
   Classroom is a TEMPLATE: \`tokens={{ ...CLASS_MOODS.day, wall: '#9ED8C6' }}\` re-colours it (walls, floor, sky, light; moods day / night),
   and slots carry the story: \`board\` (what is written; <g /> for a blank board), \`deskProps\`, \`pinboard\`, \`rows\` (layout; \`len\` 0.4
   makes lecture-hall benches), \`kids\`, \`windows\` (0 = none), \`extra\` (e.g. a Glow for a lamp). Pick a mood that fits the story's
   time and tone (a primary school is bright and colourful, a lecture hall dark and windowless, a night class bluish with a lamp).
   The other sets keep their fixed look and demo content: read their props in the export list and clear what does not belong
   (the default Classroom board says "7 x 8 = ?", the desk holds an apple and a globe: never leave them in another story).
   Flat wall pieces (WallBoard, PinBoard, WallClock) work in any room: a whiteboard in a meeting room is the same piece.
2. The place is not covered, or the set's mood does not fit the story's time of day / tone: build it with CustomRoom / RoomShell /
   Box / FloorShadow from the room kit, in ONE shared set component at the top of shots.tsx.
3. Never copy a set or a shot from another episode: reuse engine parts, not another story's scene.
- Define the set once (tokens included) and reuse that component in every shot of the same place: same layout, same props in the same spots.
  In 9:16 the left-wall windows are out of frame: show time of day with light (ceiling panels, a lamp Glow) and wall colour, not the sky.
  Give each shot's set a unique id (id="s7") and a different one again if the same set renders twice in one frame.

### Opening (the first 2 seconds, judged without sound)
The shot list writes \`episode.json.opening = { type, why }\` from the first sentence; keep it or change it with a reason in DIRECTOR.md.
- \`objet\`: the person handles an object -> S1 is an insert on the hands and the object (\`tabletopShot\`), then the person.
- \`ecrit\`: a message, a written word, a screen -> S1 shows it readable (\`phoneShot\`, \`tabletopShot\`, \`screenShot\`).
- \`contraste\`: a disproportion, a thing out of place -> one shot where both terms are seen together.
- \`choc\`: someone does something to someone -> medium shot on both people at the moment of the gesture, moving from frame 0.
- \`situation\`: the sentence explains or describes -> medium shot on the person; flagged "weak opening" (the text opens badly).
Rules: the act of the first sentence is SHOWN within the first 2 seconds (audit: among the shots covering frames 0-60, one is an insert or a gesture other than waiting or talking); at frame 0 the subject fills at least 40 % of the height of a vertical frame and is lit even at night; a face changes expression or a gesture starts within the first second. No establishing wide shot first, no title by default.

### Staging (lot V2-2)
- 2 to 4 places per story when the text allows it (the room, the corridor, outside, the car...), not one set from start to end.
- Inserts drawn FOR this story: the object, the written word, the detail named by the line. Never a generic phone or a generic table.
- Faces change expression on the strong moments (\`face\` changes inside the shot, \`faceAt\`).
- Frank colours: no blur, vignette or dimness by default. Night only when the story requires it, and the subject stays lit.
- At the strong moment: tighter frame, wider gesture, and the reaction of the second character.

### On-screen text
Subtitles of the narration are drawn automatically by the engine: NEVER write them by hand, and place nothing important in the lower third of a vertical frame. No comic "HA HA" speech bubbles, no mid-episode full-screen TitleCard, and NEVER mix languages: match every on-screen word to the episode's narration language (\`fr\` -> French only, \`en\` -> English only).
DO use concise diegetic & graphic accents (~1 shot in 4) in the episode's language so episodes feel punchy and visually distinct: time/location \`stamp\` ("URGENCES · 03H14" / "GYM · 10:15 AM"), numeric/fact \`tag\` ("15 000 €" / "2 WEEKS LEFT"), \`phoneShot\` screens, \`tabletopShot\` documents/bills, and character \`vfx\` (\`shock\`, \`sweat\`, \`focus\`, \`thought\`). Every number is real and sourced from the script.

### Board self-check (run it shot by shot on the full-size stills, not only on the contact sheet)
1 one read in a second at phone size · 2 sizes change · 3 light from a visible source · 4 the character pops (face brightest, rim light)
· 5 depth (layered foreground and background, no blur by default) · 6 the world is full · 7 perspective holds · 8 acting matches the line
· 9 continuity of costume, layout and props across shots of one place · 10 text only where allowed, spelled right, inside the frame
· 11 original characters only, nothing resembling a famous one.
Fix, re-render only the shots that fail (stills with their ids), rebuild the board, look again.

### Traps that cost time before
- Clock t is in FRAMES at 30 fps; no Math.random (use rnd(seed, i)); everything derives from t so a shot can be held or reversed.
- A hand cannot touch the head (the head is drawn after the arms): in a close-up leave the rig's arms down and draw the arm yourself.
- Props near a hand get read as the hand: keep clear space around hands.
- Mid-ground characters must sit inside the crop of EVERY shot that uses the set, not only the wide.
- Focus rings scale with the camera: wrap them in scale(0.4) about the head.
- Never cut to an empty frame: something is already on at the shot's first frame.`;


const SET_CHOICE_MODERN = `### Choosing the place
Use place() (see the shot() section): a recipe from the catalogue with this story's mood and palette, or pieces of your own. Never copy a set or a shot from another episode, and define each place once at the top of shots.tsx.
`;

/** The guide for a project that has shot(): the choice of a set is place(), not the older sets' props. */
export const modernDirectorGuide = (): string => {
  const a = DIRECTOR_GUIDE.indexOf('### Choosing the set');
  const b = DIRECTOR_GUIDE.indexOf('### Opening');
  return a < 0 || b < a ? DIRECTOR_GUIDE : `${DIRECTOR_GUIDE.slice(0, a)}${SET_CHOICE_MODERN}\n${DIRECTOR_GUIDE.slice(b)}`;
};
