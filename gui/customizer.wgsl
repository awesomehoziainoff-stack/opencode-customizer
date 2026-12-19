// OpenCode Customizer — WGSL fragment shader (contract 1.22).
// Params: 0 = CRT scanlines (0..1), 1 = film grain (0..1), 2 = vignette (0..1),
//         3 = wallpaper strength (0..1), 4/5/6 = theme bg-base R/G/B (0..1).
// Texture t_tex0 = wallpaper image.

@fragment
fn fs_main(in: RuneShaderIn) -> @location(0) vec4<f32> {
    let crt = rune_param(0u);
    let grain = rune_param(1u);
    let vignette = rune_param(2u);
    let wp_amt = rune_param(3u);
    let bg_r = rune_param(4u);
    let bg_g = rune_param(5u);
    let bg_b = rune_param(6u);

    let base = rune_sample_srgb(in.uv).rgb;
    var col = base;

    // Wallpaper behind the interface: replace pixels that match the theme background.
    if (wp_amt > 0.0) {
        let wp = rune_tex0_srgb(in.uv).rgb;
        let dr = base.r - bg_r;
        let dg = base.g - bg_g;
        let db = base.b - bg_b;
        let diff = dr * dr + dg * dg + db * db;
        let mask = wp_amt * (1.0 - smoothstep(0.0, 0.035, diff));
        col = base + (wp * 0.80 - base) * mask;
    }

    let line = 0.5 + 0.5 * sin(in.pos.y * 3.14159);
    let scan = 1.0 - crt * 0.16 * line;
    let n = sin(in.pos.x * 12.9898 + in.pos.y * 78.233) * 43758.5453;
    let g = n - floor(n);
    let grain_mul = 1.0 + (g - 0.5) * grain * 0.14;
    let dx = (in.uv.x - 0.5) * 2.0;
    let dy = (in.uv.y - 0.5) * 2.0;
    let vig = 1.0 - vignette * (dx * dx + dy * dy) * 0.35;

    let rgb = col * scan * grain_mul * vig;
    return rune_from_srgb(vec4<f32>(rgb, 1.0));
}
