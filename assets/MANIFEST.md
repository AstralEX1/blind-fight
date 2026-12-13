# MANIFEST

Curated game assets. Most SFX use stereo Ogg Vorbis. The five card-handling WAV samples are mono PCM at 44.1 kHz; particles are white/grey RGBA PNG 256px (tint with `setTint`); icons are white-on-transparent SVG (512 viewBox); fonts TTF.
Variant naming: `name_1..N` - pick randomly and vary pitch +-10%. Card WAV samples use +-2.5% pitch jitter.

## SFX

- `sfx/block_1.ogg` = block / shield up / shield absorbs hit
- `sfx/block_2.ogg` = block / shield up / shield absorbs hit
- `sfx/block_3.ogg` = block / shield up / shield absorbs hit
- `sfx/card_hover_1.ogg` = card hover / UI rollover
- `sfx/card_hover_2.ogg` = card hover / UI rollover
- `sfx/card_hover_3.ogg` = card hover / UI rollover
- `sfx/card_pick_1.ogg` = card pick / confirm
- `sfx/card_pick_2.ogg` = card pick / confirm
- `sfx/card_pick_3.ogg` = card pick (power-up flavour, 0.5s)
- `sfx/card_shuffle_1.wav` = BMacZero `shuffle.wav` sample (0.78s)
- `sfx/card_shuffle_2.wav` = BMacZero `shuffleandbridge.wav` sample (1.80s)
- `sfx/card_deal_1.wav` = BMacZero `contact2.wav`, assigned as a deal accent (0.30s)
- `sfx/card_hover_1.wav` = BMacZero `contact1.wav`, assigned as a hover tap (0.08s)
- `sfx/card_pick_1.wav` = BMacZero `cut.wav`, assigned as a pick accent (0.17s)

The card WAV source pack labels are in `context/10-build/research/37-audio/PROVENANCE.md`. The samples were not auditioned during integration.
- `sfx/coin_stake_1.ogg` = coin / stake deposit / payout
- `sfx/coin_stake_2.ogg` = coin / stake deposit / payout
- `sfx/coin_stake_3.ogg` = coin / stake deposit / payout
- `sfx/countdown_beep.ogg` = round start countdown beep (3-2-1)
- `sfx/countdown_go.ogg` = round start 'GO' blip (higher)
- `sfx/dash_1.ogg` = dash whoosh (trimmed to 0.6s)
- `sfx/dash_2.ogg` = dash / jetpack burst (trimmed to 0.5s)
- `sfx/dash_3.ogg` = dash / jetpack burst (trimmed to 0.5s)
- `sfx/death_1.ogg` = death / ragdoll body slump
- `sfx/death_2.ogg` = death / ragdoll impact (punchy)
- `sfx/death_3.ogg` = death / ragdoll impact on floor (wooden crack)
- `sfx/double_jump_1.ogg` = double jump / air jump whoosh-blip
- `sfx/double_jump_2.ogg` = double jump / air jump whoosh-blip
- `sfx/double_jump_3.ogg` = double jump / air jump whoosh-blip
- `sfx/empty_click_1.ogg` = empty magazine / dry fire click
- `sfx/empty_click_2.ogg` = empty magazine / dry fire click
- `sfx/explosion_big_1.ogg` = big explosion (crunchy boom)
- `sfx/explosion_big_2.ogg` = big explosion (crunchy boom)
- `sfx/explosion_big_3.ogg` = big explosion (low rumble boom)
- `sfx/explosion_small_1.ogg` = small explosion (8-bit pop)
- `sfx/explosion_small_2.ogg` = small explosion (8-bit pop)
- `sfx/explosion_small_3.ogg` = small explosion (8-bit pop)
- `sfx/hit_body_1.ogg` = bullet hits body (punch thud)
- `sfx/hit_body_2.ogg` = bullet hits body (punch thud)
- `sfx/hit_body_3.ogg` = bullet hits body (punch thud)
- `sfx/hit_body_heavy_1.ogg` = heavy bullet hit on body (big thud)
- `sfx/hit_body_heavy_2.ogg` = heavy bullet hit on body (big thud)
- `sfx/hit_wall_1.ogg` = bullet hits wall/platform (dull tick)
- `sfx/hit_wall_2.ogg` = bullet hits wall/platform (dull tick)
- `sfx/hit_wall_3.ogg` = bullet hits wall/platform (dull tick)
- `sfx/hurt_1.ogg` = player takes damage (short 8-bit hurt)
- `sfx/jump_1.ogg` = jump (8-bit hop); randomize variant/pitch
- `sfx/jump_2.ogg` = jump (8-bit hop); randomize variant/pitch
- `sfx/jump_3.ogg` = jump (8-bit hop); randomize variant/pitch
- `sfx/land_1.ogg` = landing thud
- `sfx/land_2.ogg` = landing thud
- `sfx/land_3.ogg` = hard landing (heavier slam)
- `sfx/match_win_fanfare_1.ogg` = match win fanfare (7.6s, buildup+flourish)
- `sfx/match_win_fanfare_2.ogg` = match win fanfare (3.9s, short)
- `sfx/reload_rack.ogg` = reload: shotgun rack (1.2s)
- `sfx/reload_shell.ogg` = reload: shell in chamber (2s)
- `sfx/ricochet_1.ogg` = bullet bounce / ricochet off wall (metal ping)
- `sfx/ricochet_2.ogg` = bullet bounce / ricochet off wall (metal ping)
- `sfx/ricochet_3.ogg` = bullet bounce / ricochet off wall (metal ping)
- `sfx/round_win_1.ogg` = round win sting (1.8s)
- `sfx/round_win_2.ogg` = round win sting (1.4s)
- `sfx/round_win_3.ogg` = round win sting (1.5s)
- `sfx/shot_heavy_1.ogg` = heavy/charged gun shot (sniper, big bullet)
- `sfx/shot_heavy_2.ogg` = heavy/charged gun shot (sniper, big bullet)
- `sfx/shot_heavy_3.ogg` = heavy/charged gun shot (sniper, big bullet)
- `sfx/shot_light_1.ogg` = default light gun shot (retro pew); randomize variant/pitch
- `sfx/shot_light_2.ogg` = default light gun shot (retro pew); randomize variant/pitch
- `sfx/shot_light_3.ogg` = default light gun shot (retro pew); randomize variant/pitch
- `sfx/shot_shotgun_1.ogg` = shotgun-ish blast (short crunchy boom)
- `sfx/shot_shotgun_2.ogg` = shotgun-ish blast (short crunchy boom)
- `sfx/shot_shotgun_3.ogg` = shotgun-ish blast (short crunchy boom)
- `sfx/shot_small_1.ogg` = tiny rapid shot (minigun/SMG tick)
- `sfx/shot_small_2.ogg` = tiny rapid shot (minigun/SMG tick)
- `sfx/shot_small_3.ogg` = tiny rapid shot (minigun/SMG tick)
- `sfx/spring_1.ogg` = spring / bounce pad card
- `sfx/ui_back.ogg` = UI back / cancel
- `sfx/ui_click_1.ogg` = UI button click
- `sfx/ui_click_2.ogg` = UI button click
- `sfx/ui_click_3.ogg` = UI button click
- `sfx/ui_error.ogg` = UI error / invalid action

## Particles

- `particles/circle_01.png` = soft circle (shockwave ring/glow, bullet glow) - white/grey RGBA 256px, tint at runtime
- `particles/circle_03.png` = soft circle (shockwave ring/glow, bullet glow) - white/grey RGBA 256px, tint at runtime
- `particles/circle_05.png` = soft circle (shockwave ring/glow, bullet glow) - white/grey RGBA 256px, tint at runtime
- `particles/dirt_01.png` = dirt/debris chunk - white/grey RGBA 256px, tint at runtime
- `particles/dirt_02.png` = dirt/debris chunk - white/grey RGBA 256px, tint at runtime
- `particles/fire_01.png` = fire puff - white/grey RGBA 256px, tint at runtime
- `particles/flame_01.png` = flame (fire bullets) - white/grey RGBA 256px, tint at runtime
- `particles/flame_03.png` = flame (fire bullets) - white/grey RGBA 256px, tint at runtime
- `particles/flare_01.png` = lens flare / flash - white/grey RGBA 256px, tint at runtime
- `particles/light_01.png` = soft light glow - white/grey RGBA 256px, tint at runtime
- `particles/light_02.png` = soft light glow - white/grey RGBA 256px, tint at runtime
- `particles/magic_01.png` = magic/energy burst (buffs, homing) - white/grey RGBA 256px, tint at runtime
- `particles/magic_03.png` = magic/energy burst (buffs, homing) - white/grey RGBA 256px, tint at runtime
- `particles/muzzle_01.png` = muzzle flash - white/grey RGBA 256px, tint at runtime
- `particles/muzzle_02.png` = muzzle flash - white/grey RGBA 256px, tint at runtime
- `particles/muzzle_03.png` = muzzle flash - white/grey RGBA 256px, tint at runtime
- `particles/muzzle_04.png` = muzzle flash - white/grey RGBA 256px, tint at runtime
- `particles/muzzle_05.png` = muzzle flash - white/grey RGBA 256px, tint at runtime
- `particles/scorch_01.png` = scorch mark / blast decal - white/grey RGBA 256px, tint at runtime
- `particles/scorch_02.png` = scorch mark / blast decal - white/grey RGBA 256px, tint at runtime
- `particles/scorch_03.png` = scorch mark / blast decal - white/grey RGBA 256px, tint at runtime
- `particles/slash_01.png` = slash arc (melee/dash swoosh) - white/grey RGBA 256px, tint at runtime
- `particles/slash_03.png` = slash arc (melee/dash swoosh) - white/grey RGBA 256px, tint at runtime
- `particles/smoke_01.png` = smoke puff (muzzle smoke, dust, explosion trail) - white/grey RGBA 256px, tint at runtime
- `particles/smoke_02.png` = smoke puff (muzzle smoke, dust, explosion trail) - white/grey RGBA 256px, tint at runtime
- `particles/smoke_05.png` = smoke puff (muzzle smoke, dust, explosion trail) - white/grey RGBA 256px, tint at runtime
- `particles/smoke_08.png` = smoke puff (muzzle smoke, dust, explosion trail) - white/grey RGBA 256px, tint at runtime
- `particles/spark_01.png` = spark (bullet impact, ricochet) - white/grey RGBA 256px, tint at runtime
- `particles/spark_02.png` = spark (bullet impact, ricochet) - white/grey RGBA 256px, tint at runtime
- `particles/spark_03.png` = spark (bullet impact, ricochet) - white/grey RGBA 256px, tint at runtime
- `particles/spark_04.png` = spark (bullet impact, ricochet) - white/grey RGBA 256px, tint at runtime
- `particles/spark_05.png` = spark (bullet impact, ricochet) - white/grey RGBA 256px, tint at runtime
- `particles/star_01.png` = star burst (crit, card pick, win confetti) - white/grey RGBA 256px, tint at runtime
- `particles/star_02.png` = star burst (crit, card pick, win confetti) - white/grey RGBA 256px, tint at runtime
- `particles/star_04.png` = star burst (crit, card pick, win confetti) - white/grey RGBA 256px, tint at runtime
- `particles/star_06.png` = star burst (crit, card pick, win confetti) - white/grey RGBA 256px, tint at runtime
- `particles/trace_01.png` = streak/trace (bullet trail, dash trail) - white/grey RGBA 256px, tint at runtime
- `particles/trace_02.png` = streak/trace (bullet trail, dash trail) - white/grey RGBA 256px, tint at runtime
- `particles/trace_04.png` = streak/trace (bullet trail, dash trail) - white/grey RGBA 256px, tint at runtime
- `particles/twirl_01.png` = twirl swirl (portal/phase) - white/grey RGBA 256px, tint at runtime
- `particles/window_01.png` = window/frame glow - white/grey RGBA 256px, tint at runtime

## Card icons

- `icons/armor.svg` = card icon: armor (white on transparent, 512 viewBox)
- `icons/bat_wing.svg` = card icon: bat wing (white on transparent, 512 viewBox)
- `icons/bomb.svg` = card icon: bomb (white on transparent, 512 viewBox)
- `icons/boomerang.svg` = card icon: boomerang (white on transparent, 512 viewBox)
- `icons/boot_jump.svg` = card icon: boot jump (white on transparent, 512 viewBox)
- `icons/bouncing_bullet.svg` = card icon: bouncing bullet (white on transparent, 512 viewBox)
- `icons/broken_shield.svg` = card icon: broken shield (white on transparent, 512 viewBox)
- `icons/bullet.svg` = card icon: bullet (white on transparent, 512 viewBox)
- `icons/bullet_heavy.svg` = card icon: bullet heavy (white on transparent, 512 viewBox)
- `icons/cannon.svg` = card icon: cannon (white on transparent, 512 viewBox)
- `icons/cluster_bomb.svg` = card icon: cluster bomb (white on transparent, 512 viewBox)
- `icons/crit_burst.svg` = card icon: crit burst (white on transparent, 512 viewBox)
- `icons/crosshair.svg` = card icon: crosshair (white on transparent, 512 viewBox)
- `icons/explosion.svg` = card icon: explosion (white on transparent, 512 viewBox)
- `icons/flame.svg` = card icon: flame (white on transparent, 512 viewBox)
- `icons/frost.svg` = card icon: frost (white on transparent, 512 viewBox)
- `icons/ghost_phase.svg` = card icon: ghost phase (white on transparent, 512 viewBox)
- `icons/heart.svg` = card icon: heart (white on transparent, 512 viewBox)
- `icons/hourglass_reload.svg` = card icon: hourglass reload (white on transparent, 512 viewBox)
- `icons/ice_bolt.svg` = card icon: ice bolt (white on transparent, 512 viewBox)
- `icons/lifesteal_fangs.svg` = card icon: lifesteal fangs (white on transparent, 512 viewBox)
- `icons/lightning.svg` = card icon: lightning (white on transparent, 512 viewBox)
- `icons/magnet_homing.svg` = card icon: magnet homing (white on transparent, 512 viewBox)
- `icons/minigun.svg` = card icon: minigun (white on transparent, 512 viewBox)
- `icons/pistol.svg` = card icon: pistol (white on transparent, 512 viewBox)
- `icons/poison.svg` = card icon: poison (white on transparent, 512 viewBox)
- `icons/reload_barrel.svg` = card icon: reload barrel (white on transparent, 512 viewBox)
- `icons/revolver.svg` = card icon: revolver (white on transparent, 512 viewBox)
- `icons/ricochet.svg` = card icon: ricochet (white on transparent, 512 viewBox)
- `icons/shield.svg` = card icon: shield (white on transparent, 512 viewBox)
- `icons/shotgun.svg` = card icon: shotgun (white on transparent, 512 viewBox)
- `icons/skull.svg` = card icon: skull (white on transparent, 512 viewBox)
- `icons/sniper.svg` = card icon: sniper (white on transparent, 512 viewBox)
- `icons/speed.svg` = card icon: speed (white on transparent, 512 viewBox)
- `icons/spring.svg` = card icon: spring (white on transparent, 512 viewBox)
- `icons/target.svg` = card icon: target (white on transparent, 512 viewBox)

## Music

- `music/action_boss_145bpm.ogg` = energetic 8-bit action track, 145 BPM (62.9s, loopable per author)
- `music/battle_loop_8bit.ogg` = short energetic 8-bit battle loop (26.7s, loops)

## Map tiles (Kenney Abstract Platformer, CC0)

- `kenney-abstract/spritesheet_tiles.{png,xml}` = 4 colour sets (Green, Blue, Yellow, Brown) x 27 tiles, 64 px; tile numbers differ per set, roles are in `game/src/render/kenney.ts` (`SKINS`)
- `kenney-abstract/spritesheet_other.{png,xml}` = plants, vines, fences, fluids (bottom-edge hazard), signs, doors
- `kenney-abstract/spritesheet_items.{png,xml}` = gems, keys, coins (floating decoration)
- `kenney-abstract/bg/set{1..4}_{background,tiles,hills}.png` = 640x480 background layers (1 tan, 2 purple, 3 cream, 4 brown)
- `kenney-abstract/License.txt` = pack licence (CC0)

## Fonts

- `fonts/Bungee-Regular.ttf` = display: bold signage caps (titles, numbers) - candidate B
- `fonts/Inter-Variable.ttf` = UI body font, variable opsz+wght (neutral alternative to Rubik)
- `fonts/LilitaOne-Regular.ttf` = display: chunky, friendly (card names, titles) - candidate A
- `fonts/Rubik-Variable.ttf` = UI body font, variable weight 300-900 (clean, slightly rounded)
- `fonts/RubikMonoOne-Regular.ttf` = display: heavy monospaced caps (HUD, scores) - candidate C
### Deck cues

The 48 kHz Ogg Vorbis effects `sfx/card_tick_1.ogg`, `sfx/card_slide_1.ogg` and `sfx/card_land_1.ogg` mark pointer focus, card travel and arrival. `sfx/match_stamp_1.ogg` accompanies the final stamp on a draw or loss. All four are CC0. Sources are in LICENSES.md. These clips are from the sound-effects kit, based on Vox's sound-pass approach.
