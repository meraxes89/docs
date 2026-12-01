use std::time::Instant;
use innertube_rs::{FormatFilter, FormatType, Innertube, QualityPreference, SearchResultItem};

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let query = if args.is_empty() {
        "blinding lights".to_string()
    } else {
        args.join(" ")
    };

    println!("=== yt_probe ({} / {}) ===", std::env::consts::ARCH, std::env::consts::OS);
    println!("Query: {:?}", query);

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

    let audio_filter = FormatFilter {
        format_type: FormatType::AudioOnly,
        quality: QualityPreference::Highest,
        container: None,
    };

    // If query looks like an 11-char videoId without spaces, resolve directly; otherwise search first
    let target_ids: Vec<(String, String)> = if query.len() == 11 && !query.contains(' ') {
        vec![(query.clone(), query.clone())]
    } else {
        let t_s = Instant::now();
        match yt.search(&query, None).await {
            Ok(res) => {
                println!("search({:?}): OK ({} items, {:?})", query, res.items.len(), t_s.elapsed());
                res.items
                    .into_iter()
                    .filter_map(|item| match item {
                        SearchResultItem::Video(v) => Some((v.video_id, v.title)),
                        _ => None,
                    })
                    .take(3)
                    .collect()
            }
            Err(e) => {
                println!("search({:?}): ERR ({:?}): {}", query, t_s.elapsed(), e);
                return;
            }
        }
    };

    for (vid, title) in target_ids {
        let t = Instant::now();
        match yt.get_video_info(&vid).await {
            Ok(info) => {
                let dur = t.elapsed();
                match innertube_rs::endpoints::player::select_format(&info, &audio_filter) {
                    Ok(fmt) => {
                        let itag = fmt.itag;
                        let mime = &fmt.mime_type;
                        let bitrate = fmt.bitrate;
                        let aq = fmt.audio_quality.as_deref().unwrap_or("-");
                        let sr = fmt.audio_sample_rate.as_deref().unwrap_or("-");
                        let ch = fmt.audio_channels.unwrap_or(0);
                        match innertube_rs::endpoints::player::resolve_stream_url(fmt, &yt.player.decipherer) {
                            Ok(url) => {
                                let host = url.split('/').nth(2).unwrap_or("unknown");
                                let tf = Instant::now();
                                match http.get(&url).header("Range", "bytes=0-65535").send().await {
                                    Ok(r) => {
                                        let status = r.status();
                                        let cl = r
                                            .headers()
                                            .get("content-range")
                                            .and_then(|v| v.to_str().ok())
                                            .unwrap_or("-")
                                            .to_string();
                                        let n = r.bytes().await.map(|b| b.len()).unwrap_or(0);
                                        println!(
                                            "  [{} | {}] itag={} mime={:?} bitrate={}bps aq={} sr={}Hz ch={} host={} resolve={:?} status={} bytes={} range={} fetch={:?}",
                                            vid, title, itag, mime, bitrate, aq, sr, ch, host, dur, status, n, cl, tf.elapsed()
                                        );
                                    }
                                    Err(e) => println!("  [{} | {}] resolve={:?} HTTP ERR: {}", vid, title, dur, e),
                                }
                            }
                            Err(e) => println!("  [{} | {}] DECIPHER ERR ({:?}): {}", vid, title, dur, e),
                        }
                    }
                    Err(e) => println!("  [{} | {}] FORMAT ERR ({:?}): {}", vid, title, dur, e),
                }
            }
            Err(e) => println!("  [{} | {}] RESOLVE ERR ({:?}): {}", vid, title, t.elapsed(), e),
        }
    }

    #[cfg(feature = "botguard")]
    {
        let t_bg = Instant::now();
        if let Ok(mut bg) = rustypipe_botguard::BotguardBuilder::default().init().await {
            let t_pot = Instant::now();
            match bg.mint_token("4NRXx6U8ABQ").await {
                Ok(pot) => println!("Botguard mint_token: OK in {:?} (init {:?}), len={}", t_pot.elapsed(), t_bg.elapsed(), pot.len()),
                Err(e) => println!("Botguard mint_token ERR: {}", e),
            }
        }
    }
}
