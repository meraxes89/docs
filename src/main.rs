use std::time::Instant;
use innertube_rs::{FormatFilter, FormatType, Innertube, QualityPreference};

#[tokio::main]
async fn main() {
    println!("=== yt_probe Elite Audio & Multi-Link Check ({} / {}) ===", std::env::consts::ARCH, std::env::consts::OS);

    let http = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36")
        .build()
        .unwrap();

    let t_init = Instant::now();
    let mut yt = match Innertube::new().await {
        Ok(c) => {
            println!("Innertube::new(): OK in {:?}", t_init.elapsed());
            c
        }
        Err(e) => {
            println!("Innertube::new(): ERR in {:?}: {}", t_init.elapsed(), e);
            return;
        }
    };

    #[cfg(feature = "botguard")]
    {
        let t_bg = Instant::now();
        match rustypipe_botguard::BotguardBuilder::default().init().await {
            Ok(mut bg) => {
                let t_pot = Instant::now();
                match bg.mint_token("4NRXx6U8ABQ").await {
                    Ok(pot) => {
                        println!("Botguard mint_token: OK in {:?} (init {:?}), len={}", t_pot.elapsed(), t_bg.elapsed(), pot.len());
                        yt.session.po_token = Some(pot);
                    }
                    Err(e) => println!("Botguard mint_token ERR: {}", e),
                }
            }
            Err(e) => println!("Botguard::init ERR: {}", e),
        }
    }

    // 1. Inspect ALL audio formats for Blinding Lights (4NRXx6U8ABQ)
    println!("\n--- 1. All Audio Formats for 4NRXx6U8ABQ (Blinding Lights) ---");
    match yt.get_video_info("4NRXx6U8ABQ").await {
        Ok(info) => {
            if let Some(sd) = &info.streaming_data {
                for f in sd.adaptive_formats.iter().filter(|f| f.is_audio_only()) {
                    println!(
                        "  [default] itag={} mime={:?} bitrate={}bps aq={} sr={}Hz ch={}",
                        f.itag,
                        f.mime_type,
                        f.bitrate,
                        f.audio_quality.as_deref().unwrap_or("-"),
                        f.audio_sample_rate.as_deref().unwrap_or("-"),
                        f.audio_channels.unwrap_or(0)
                    );
                }
            }
        }
        Err(e) => println!("  [default] get_video_info ERR: {}", e),
    }

    let opus_filter = FormatFilter {
        format_type: FormatType::AudioOnly,
        quality: QualityPreference::Highest,
        container: Some("webm".to_string()),
    };
    let any_audio_filter = FormatFilter {
        format_type: FormatType::AudioOnly,
        quality: QualityPreference::Highest,
        container: None,
    };

    println!("\n--- 2. YTMUSIC client check for 4NRXx6U8ABQ (Opus webm) ---");
    match yt.get_music_streaming_data("4NRXx6U8ABQ", &opus_filter).await {
        Ok(fmt) => println!(
            "  YTMUSIC Opus: itag={} mime={:?} bitrate={}bps sr={}Hz",
            fmt.itag, fmt.mime_type, fmt.bitrate, fmt.audio_sample_rate.as_deref().unwrap_or("-")
        ),
        Err(e) => println!("  YTMUSIC Opus ERR: {}", e),
    }

    // 3. Solve 5 links (Opus preferred, fallback to highest audio) + Range fetch
    let tracks = [
        ("4NRXx6U8ABQ", "The Weeknd - Blinding Lights"),
        ("5NV6Rdv1a3I", "Daft Punk - Get Lucky"),
        ("dQw4w9WgXcQ", "Rick Astley - Never Gonna Give You Up"),
        ("kJQP7kiw5Fk", "Luis Fonsi - Despacito"),
        ("JGwWNGJdvx8", "Ed Sheeran - Shape of You"),
    ];

    println!("\n--- 3. Multi-Link Solve & Range Probe (Opus webm preferred -> fallback) ---");
    for (vid, title) in &tracks {
        let t = Instant::now();
        match yt.get_video_info(vid).await {
            Ok(info) => {
                let dur = t.elapsed();
                let fmt = innertube_rs::endpoints::player::select_format(&info, &opus_filter)
                    .or_else(|_| innertube_rs::endpoints::player::select_format(&info, &any_audio_filter));
                match fmt {
                    Ok(f) => {
                        match innertube_rs::endpoints::player::resolve_stream_url_full(
                            f,
                            &yt.player.decipherer,
                            yt.session.po_token.as_deref(),
                            None,
                        ) {
                            Ok(url) => {
                                let tf = Instant::now();
                                match http.get(&url).header("Range", "bytes=0-65535").send().await {
                                    Ok(r) => {
                                        let status = r.status();
                                        let n = r.bytes().await.map(|b| b.len()).unwrap_or(0);
                                        println!(
                                            "  [{} | {}]: itag={} mime={:?} bitrate={}bps sr={}Hz resolve={:?} status={} bytes={} fetch={:?}",
                                            vid,
                                            title,
                                            f.itag,
                                            f.mime_type,
                                            f.bitrate,
                                            f.audio_sample_rate.as_deref().unwrap_or("-"),
                                            dur,
                                            status,
                                            n,
                                            tf.elapsed()
                                        );
                                    }
                                    Err(e) => println!("  [{} | {}]: HTTP ERR: {}", vid, title, e),
                                }
                            }
                            Err(e) => println!("  [{} | {}]: DECIPHER ERR: {}", vid, title, e),
                        }
                    }
                    Err(e) => println!("  [{} | {}]: FORMAT ERR: {}", vid, title, e),
                }
            }
            Err(e) => println!("  [{} | {}]: RESOLVE ERR ({:?}): {}", vid, title, t.elapsed(), e),
        }
    }
}
