# Clutch Slugger 3D

A 3D web baseball batting game in the style of MLB Clutch Hit Baseball, built with three.js. Runs in desktop and mobile browsers (portrait or landscape).

## Run

```bash
npm install
npm run dev        # http://localhost:5173 (also exposed on your LAN for testing on a phone)
npm run build      # static output in dist/, host on any static server
npm run preview    # serve the built dist/
```

## Controls

| | PC | Mobile |
|---|---|---|
| Aim the batting circle | Mouse, or WASD / arrow keys | Drag anywhere |
| Swing | Click or Space | Tap the screen or the SWING button |
| Pause | Esc or the II button | II button |

Timing decides direction (early pulls to left field, late goes to right). Placing the circle a little under the ball gives fly balls and home runs; over the ball gives grounders.

## Modes

- **Clutch Mode**: 10 bottom-of-the-9th scenarios. Win before 3 outs. Stars depend on how many outs you used. Progress is saved in localStorage.
- **Home Run Derby**: 10 outs; any swing that isn't a home run is an out.
- **Batting Practice**: endless swings.
- **Pitcher Mode**: 5 top-of-the-9th save situations against a CPU lineup. Pick a pitch (buttons or keys 1-6), aim at the zone (a dashed line previews the pitch's path and break, and the catcher sets his glove there), click/tap to lock the target, then stop the moving needle. Green = on target; the farther from green, the farther the pitch drifts. Get 3 outs before the CPU ties it. Stars depend on runs allowed.
- **Multiplayer**: online 1v1 for 3 innings (extra innings if tied). Player 1 taps *Create Room* and shares the 5-character code; player 2 enters it under *Join*. When both press *Ready* the match starts. Player 2 (away) bats in the top of each inning while player 1 pitches, then they swap. Both players use Pro settings.
- **Difficulty**: Rookie (slower pitches, bigger circle, pitch-location marker), Pro, All-Star.

## Multiplayer networking

The two browsers connect directly over WebRTC using [PeerJS](https://peerjs.com/). The free PeerJS cloud broker is only used to introduce them (the room code maps to a peer ID), so no game server is needed.

- The batting player's browser decides every pitch result (take, miss or batted ball) so swing timing has no lag; the pitching player's browser sends the pitch and replays the result.
- A heartbeat ends the match with "Opponent left" if a player disconnects.
- Some strict corporate or mobile-carrier networks block direct WebRTC connections. If players can't connect, try another network; for production you can add a TURN server.
- To use your own PeerJS server instead of the public one, build with `VITE_PEER_HOST`, `VITE_PEER_PORT`, `VITE_PEER_PATH` (and `VITE_PEER_SECURE=false` for plain http).

## Code layout

- `src/main.js`: renderer, lights, menus, main loop
- `src/game.js`: game state machine, swing/contact model, count/outs/runners, cameras, Clutch levels
- `src/physics.js`: batted-ball flight (drag + lift), bounces, wall, foul/fair, fielder intercept
- `src/pitcherMode.js`: pitcher mode (pitch select, aim preview, accuracy meter, CPU batter)
- `src/mp.js`: multiplayer match logic (innings, role swap, syncing pitches and results)
- `src/net.js`: PeerJS room create/join, messaging, heartbeat
- `src/pitch.js`: pitch types, pitch selection, breaking-ball trajectories
- `src/characters.js`: model loading, procedural IK batting swing and pitching windup, fielders, runners
- `src/runners.js`: base runner visuals (lead-offs, running the bases, outs, scoring)
- `src/field.js`: procedural stadium (field, walls, stands, instanced crowd)
- `src/input.js`, `src/audio.js` (synthesized WebAudio sounds), `src/ui.js`

## Credits

- 3D characters: "Baseball Player" by vinish.dev (https://vinish.dev/free-3d-models/), licensed CC BY 4.0. Used for the batter, pitcher, fielders and base runners; the away team kit is recoloured and the model's built-in bat is hidden in favour of an animated bat.
- Bat, ball, and stadium are generated in code. Sounds are synthesized at runtime.
