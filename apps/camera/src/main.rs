#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let config = camera::config::Config::load()?;
    let filter = std::env::var("RUST_LOG").unwrap_or_else(|_| config.log_level.clone());
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_new(filter)?)
        .init();
    camera::run(config).await?;
    Ok(())
}
