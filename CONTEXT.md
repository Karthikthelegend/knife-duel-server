# KNIFE DUEL — Project Context

## GAME
**Knife Duel** — 1v1 fast-paced 3D arcade duel
Inspired by: Deadshot.io movement + Roblox Knife Duel mechanics

## PLATFORM
CrazyGames HTML5 (Desktop + Mobile touch)
Static output: `/dist/index.html` — zero server required at runtime

## PERSPECTIVE
- Default: **First-Person** view
- Press `V` to toggle -> tight **Over-The-Shoulder Third-Person**

## CONTROLS
| Key / Input | Action |
|---|---|
| WASD | Move |
| Space | Jump |
| C | Slide |
| Left-Click | Throw Knife |
| F | Melee Slash |
| Shift | Dash |
| V | Toggle POV |
| Esc | Pause / Menu |

## MULTIPLAYER
- **PeerJS (WebRTC P2P)** — zero server cost
- Seamless **AI Bot fallback** if no peer connects within 6 seconds

## DATA PERSISTENCE
- Primary: localStorage
- Fallback: CrazyGames Cloud Save API

## RULES
- All gameplay tuning numbers -> /src/config/gameplay.ts
- All economy numbers -> /src/config/economy.ts
- Cosmetics are **visual only** — zero pay-to-win

## TECH STACK
- TypeScript + Three.js + Vite
- No heavy front-end frameworks
- PeerJS for WebRTC P2P networking
