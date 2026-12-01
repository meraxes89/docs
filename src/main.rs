use std::time::Instant;
use innertube_rs::{FormatFilter, FormatType, Innertube, QualityPreference, SearchResultItem};

#[tokio::main]
async fn main() {
    println!("=== Streamify Rust Extractor Probe (innertube-rs 0.12.0) ===");
    println!("Target arch: {}, os: {}", std::env::consts::ARCH, std::env::consts::OS);

    let http = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36")
        .build()
        .unwrap();

    let test_videos = [
        ("5NV6Rdv1a3I", "Daft Punk - Get Lucky (Official Audio)"),
        ("dQw4w9WgXcQ", "Rick Astley - Never Gonna Give You Up"),
        ("kJQP7kiw5Fk", "Luis Fonsi - Despacito"),
    ];

    // =========================================================================
    // 1. innertube-rs (0.12.0) Probe
    // =========================================================================
    println!("\n================ 1. innertube-rs (0.12.0) ================");
    let t_it = Instant::now();
    match Innertube::new().await {
        Ok(yt) => {
            println!("Innertube::new(): OK in {:?}", t_it.elapsed());

            let t_s = Instant::now();
            match yt.search("daft punk get lucky", None).await {
                Ok(res) => {
                    println!("search: OK ({} items, {:?})", res.items.len(), t_s.elapsed());
                    if let Some(SearchResultItem::Video(v)) = res.items.first() {
                        println!("  Top: {} (id={})", v.title, v.video_id);
                    }
                }
                Err(e) => println!("search: ERR ({:?}): {}", t_s.elapsed(), e),
            }

            let audio_filter = FormatFilter {
                format_type: FormatType::AudioOnly,
                quality: QualityPreference::Highest,
                container: None,
            };

            for (vid, label) in &test_videos {
                let t = Instant::now();
                match yt.get_stream_url(vid, &audio_filter).await {
                    Ok(url) => {
                        let dur = t.elapsed();
                        let tf = Instant::now();
                        match http.get(&url).header("Range", "bytes=0-65535").send().await {
                            Ok(r) => {
                                let status = r.status();
                                let n = r.bytes().await.map(|b| b.len()).unwrap_or(0);
                                println!(
                                    "  [{} | {}]: resolve={:?}, status={}, bytes={}, fetch={:?}",
                                    vid, label, dur, status, n, tf.elapsed()
                                );
                            }
                            Err(e) => println!("  [{}]: resolve={:?}, HTTP ERR: {}", vid, dur, e),
                        }
                    }
                    Err(e) => println!("  [{} | {}]: RESOLVE ERR ({:?}): {}", vid, label, t.elapsed(), e),
                }
            }
        }
        Err(e) => println!("Innertube::new(): ERR in {:?}: {}", t_it.elapsed(), e),
    }

    // =========================================================================
    // 2. rustypipe-botguard (0.1.2) Probe (if enabled)
    // =========================================================================
    #[cfg(feature = "botguard")]
    {
        println!("\n================ 2. rustypipe-botguard (0.1.2) ================");
        let t_bg = Instant::now();
        match rustypipe_botguard::BotguardBuilder::default().init().await {
            Ok(mut bg) => {
                println!("Botguard::init(): OK in {:?}", t_bg.elapsed());
                let t_pot = Instant::now();
                match bg.mint_token("5NV6Rdv1a3I").await {
                    Ok(pot) => println!("mint_token(5NV6Rdv1a3I): OK in {:?}, len={}", t_pot.elapsed(), pot.len()),
                    Err(e) => println!("mint_token: ERR ({:?}): {}", t_pot.elapsed(), e),
                }
            }
            Err(e) => println!("Botguard::init(): ERR in {:?}: {}", t_bg.elapsed(), e),
        }
    }
}
