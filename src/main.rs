use std::time::Instant;
use innertube_rs::{FormatFilter, FormatType, Innertube, QualityPreference, SearchResultItem};
use rustypipe::client::{ClientType, RustyPipe};

#[tokio::main]
async fn main() {
    println!("=== Streamify Rust Extractor Probe ===");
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
        match rustypipe_botguard::BotguardBuilder::default().build().await {
            Ok(mut bg) => {
                println!("Botguard::build(): OK in {:?}", t_bg.elapsed());
                let t_pot = Instant::now();
                match bg.get_po_token("5NV6Rdv1a3I").await {
                    Ok(pot) => println!("get_po_token(5NV6Rdv1a3I): OK in {:?}, len={}", t_pot.elapsed(), pot.len()),
                    Err(e) => println!("get_po_token: ERR ({:?}): {}", t_pot.elapsed(), e),
                }
            }
            Err(e) => println!("Botguard::build(): ERR in {:?}: {}", t_bg.elapsed(), e),
        }
    }

    // =========================================================================
    // 3. rustypipe (0.11.4) Summary Probe
    // =========================================================================
    println!("\n================ 3. rustypipe (0.11.4) ================");
    let rp = RustyPipe::new();
    for (vid, _) in &test_videos {
        let t = Instant::now();
        match rp.query().player(vid).await {
            Ok(p) => {
                if let Some(a) = p.audio_streams.iter().max_by_key(|s| s.bitrate) {
                    let tf = Instant::now();
                    let status = http.get(&a.url).header("Range", "bytes=0-65535").send().await.map(|r| r.status().to_string()).unwrap_or_else(|e| e.to_string());
                    println!("  DEFAULT [{}]: resolve={:?}, itag={}, status={}, fetch={:?}", vid, t.elapsed(), a.itag, status, tf.elapsed());
                }
            }
            Err(e) => println!("  DEFAULT [{}]: ERR ({:?}): {}", vid, t.elapsed(), e),
        }
    }
    let t_d = Instant::now();
    match rp.query().player_from_client("5NV6Rdv1a3I", ClientType::Desktop).await {
        Ok(p) => println!("  Desktop [5NV6Rdv1a3I]: OK ({:?}, {} audio)", t_d.elapsed(), p.audio_streams.len()),
        Err(e) => println!("  Desktop [5NV6Rdv1a3I]: ERR ({:?}): {}", t_d.elapsed(), e),
    }
}
