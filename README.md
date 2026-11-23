# TexelSmith

TexelSmith applies tiled materials to Blockbench cube models. Its Material
Library and settings live in their own Materialize mode, between Edit and Paint.

## What it does

- Browse and search built-in or user textures, including subfolders.
- Import opaque 16×16 block textures from the newest installed Minecraft client.
- Import BBModels as standalone snapshots and sync them again from their source files.
- Use one texture everywhere, or directional files such as `stone_top.png`,
  `stone_side.png`, and `stone_north.png`.
- Save per-cube generation settings with the model and adjust color, bevels, tiling, and repeats.
- Pack materialized faces into the atlas, regenerate eligible faces, and bake AO
  to a separate multiply layer.
- Configure and refresh AO for cubes without assigning a material; AO-only textures
  do not receive a generated material layer.

On Linux, user materials live in `$XDG_DATA_HOME/TexelSmith/materials`; other
desktop platforms use Blockbench’s user-data folder. Choose **Open library** in
Material Library to open it.

## Development

Requires Node.js 22.12+ and Blockbench desktop.

```sh
npm install
npm run dev
```

In Blockbench, choose **File → Plugins → Load Plugin from File** and select
`dist/texel_smith.js`. The watcher rebuilds and reloads it. Set
`TEXELSMITH_HOT_RELOAD_PORT` to change the reload port.

## Commands

- `npm run check` type-checks.
- `npm run build` creates the production bundle.
- `npm test` builds and runs the lifecycle smoke test.

## License

The code is licensed under GPL-3.0-only. Bundled material textures are CC0 1.0;
see [materials/LICENSE](materials/LICENSE).
