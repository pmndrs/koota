# Minecraft-like

Run `pnpm examples minecraft-like --frontend react`. You start on a grass plane with one block. Press **G** to grow a landscape around you. Generating again replaces the terrain and keeps blocks you placed yourself.

| Control                      | Action                                     |
| ---------------------------- | ------------------------------------------ |
| WASD or arrow keys           | Move                                       |
| Space                        | Jump                                       |
| Drag / scroll                | Look around / zoom the third-person camera |
| F                            | Switch first- and third-person views       |
| 1 / 2                        | Equip a dirt block / hammer                |
| Primary click                | Place a block against a nearby surface     |
| Hold primary with the hammer | Mine a nearby block                        |
| R                            | Spawn a pig nearby                         |
| E                            | Mount a nearby pig or dismount             |

The React and headless frontends share the gameplay schedule. Run `pnpm examples minecraft-like --headless` for the simulation or `pnpm --filter @examples/minecraft-like test` for gameplay tests. Append `?debug` to the browser URL to see colliders, keys, and frame timing.

Ported from the [Minecraft-like workshop](https://github.com/krispya/minecraft-like/tree/ec8be60160c780ceba1c8b2a5fc89832fe77ebd7). The hammer is adapted from [Minecraft Diamond Axe by Blender3D](https://sketchfab.com/models/0d62f4d3676545c88ec8523213c055dd), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The Minetest block textures retain their [original credits and license](src/frontends/react/assets/blocks/license.txt).
