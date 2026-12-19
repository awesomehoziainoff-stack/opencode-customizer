// OpenCode Customizer — WGSL fragment shader (contract 1.22).
// Params: 0 = CRT scanlines (0..1), 1 = film grain (0..1), 2 = vignette (0..1).
@fragment
fn fs_main(in: RuneShaderIn) -> @location(0) vec4<f32> {
    let crt = rune_param(0u);
    let grain = rune_param(1u);
    let vignette = rune_param(2u);

    let base = rune_sample_srgb(in.uv).rgb;

    let line = 0.5 + 0.5 * sin(in.pos.y * 3.14159);
    let scan = 1.0 - crt * 0.16 * line;

    let n = sin(in.pos.x * 12.9898 + in.pos.y * 78.233) * 43758.5453;
    let g = n - floor(n);
    let grainMul = 1.0 + (g - 0.5) * grain * 0.14;

    let dx = (in.uv.x - 0.5) * 2.0;
    let dy = (in.uv.y - 0.5) * 2.0;
    let vig = 1.0 - vignette * (dx * dx + dy * dy) * 0.35;

    let rgb = base * scan * grainMul * vig;
    return rune_from_srgb(vec4<f32>(rgb, 1.0));
}