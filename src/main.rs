use std::time::Instant;
use innertube_rs::{FormatFilter, FormatType, Innertube, QualityPreference};

#[tokio::main]
async fn main() {
    println!("=== yt_probe Elite Opus 251 & Multi-Link Check ({} / {}) ===", std::env::consts::ARCH, std::env::consts::OS);

    let http = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36")
        .build()
        .unwrap();

    let t_init = Instant::now();
    let yt = match Innertube::new().await {
        Ok(c) => {
            println!("Innertube::new(): OK in {:?}", t_init.elapsed());
            c
        }
        Err(e) => {
            println!("Innertube::new(): ERR in {:?}: {}", t_init.elapsed(), e);
            return;
        }
    };

    let mut po_token: Option<String> = None;

    #[cfg(feature = "botguard")]
    {
        let t_bg = Instant::now();
        match rustypipe_botguard::BotguardBuilder::default().init().await {
            Ok(mut bg) => {
                let t_pot = Instant::now();
                match bg.mint_token("4NRXx6U8ABQ").await {
                    Ok(pot) => {
                        println!("Botguard mint_token: OK in {:?} (init {:?}), len={}", t_pot.elapsed(), t_bg.elapsed(), pot.len());
                        po_token = Some(pot);
                    }
                    Err(e) => println!("Botguard mint_token ERR: {}", e),
                }
            }
            Err(e) => println!("Botguard::init ERR: {}", e),
        }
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

    let tracks = [
        ("4NRXx6U8ABQ", "The Weeknd - Blinding Lights"),
        ("5NV6Rdv1a3I", "Daft Punk - Get Lucky"),
        ("dQw4w9WgXcQ", "Rick Astley - Never Gonna Give You Up"),
        ("kJQP7kiw5Fk", "Luis Fonsi - Despacito"),
        ("JGwWNGJdvx8", "Ed Sheeran - Shape of You"),
    ];

    println!("\n--- YTMUSIC Opus (itag=251 / 48kHz) -> Fallback + Range Probe ---");
    for (vid, title) in &tracks {
        let t = Instant::now();
        // Prefer YTMUSIC client for Opus 251 (48 kHz)
        let res = match yt.get_music_streaming_data(vid, &opus_filter).await {
            Ok(fmt) => Ok(("YTMUSIC", fmt)),
            Err(ytm_err) => {
                // Fallback to default get_video_info
                match yt.get_video_info(vid).await {
                    Ok(info) => {
                        match innertube_rs::endpoints::player::select_format(&info, &opus_filter)
                            .or_else(|_| innertube_rs::endpoints::player::select_format(&info, &any_audio_filter))
                        {
                            Ok(f) => {
                                let mut cloned = f.clone();
                                match innertube_rs::endpoints::player::resolve_stream_url_full(
                                    f,
                                    &yt.player.decipherer,
                                    po_token.as_deref(),
                                    None,
                                ) {
                                    Ok(u) => {
                                        cloned.url = Some(u);
                                        Ok(("DEFAULT", cloned))
                                    }
                                    Err(e) => Err(format!("decipher err: {e}")),
                                }
                            }
                            Err(e) => Err(format!("format err: {e}")),
                        }
                    }
                    Err(e) => Err(format!("ytm={ytm_err}; default={e}")),
                }
            }
        };

        let dur = t.elapsed();
        match res {
            Ok((client, fmt)) => {
                let mut url = fmt.url.unwrap_or_default();
                if let Some(ref pot) = po_token {
                    if !url.contains("pot=") {
                        url = format!("{url}&pot={pot}");
                    }
                }
                let tf = Instant::now();
                match http.get(&url).header("Range", "bytes=0-65535").send().await {
                    Ok(r) => {
                        let status = r.status();
                        let n = r.bytes().await.map(|b| b.len()).unwrap_or(0);
                        println!(
                            "  [{} | {}] client={} itag={} mime={:?} bitrate={}bps sr={}Hz resolve={:?} status={} bytes={} fetch={:?}",
                            vid,
                            title,
                            client,
                            fmt.itag,
                            fmt.mime_type,
                            fmt.bitrate,
                            fmt.audio_sample_rate.as_deref().unwrap_or("-"),
                            dur,
                            status,
                            n,
                            tf.elapsed()
                        );
                    }
                    Err(e) => println!("  [{} | {}] client={} resolve={:?} HTTP ERR: {}", vid, title, client, dur, e),
                }
            }
            Err(e) => println!("  [{} | {}] ERR ({:?}): {}", vid, title, dur, e),
        }
    }
}
