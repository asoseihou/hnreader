//! Leitura pelo celular na rede de casa. Desligado por padrão; cada aparelho entra com a chave do QR code.
use crate::{http, util::*};
use base64::{engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD}, Engine};
use serde_json::{json, Value};
use std::{fs, net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, UdpSocket}, path::PathBuf, sync::Mutex};
use tauri::async_runtime::JoinHandle;

pub const COOKIE: &str = "leitor";
pub const PORT: u16 = 4180;
static SERVER: Mutex<Option<(SocketAddr, JoinHandle<()>)>> = Mutex::new(None);

fn file() -> PathBuf {
    data().join("celular.json")
}
fn new_key() -> String {
    URL_SAFE_NO_PAD.encode(random(24))
}
/// Fica na memória: ler o arquivo no meio de uma gravação trocaria a chave e desligaria os celulares.
static CONFIG: Mutex<Option<(bool, String)>> = Mutex::new(None);
fn config() -> R<(bool, String)> {
    let mut now = CONFIG.lock().unwrap();
    if now.is_none() {
        *now = Some(load()?);
    }
    Ok(now.clone().unwrap())
}
fn load() -> R<(bool, String)> {
    let c = fs::read(file()).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
    if let Some((on, key)) = c.and_then(|c| Some((c["on"].as_bool()?, c["key"].as_str()?.to_string()))) {
        if key.len() >= 20 {
            return Ok((on, key));
        }
    }
    let key = new_key();
    write(false, &key)?;
    Ok((false, key))
}
fn save(on: bool, key: &str) -> R<()> {
    let mut now = CONFIG.lock().unwrap();
    write(on, key)?;
    *now = Some((on, key.into()));
    Ok(())
}
fn write(on: bool, key: &str) -> R<()> {
    Ok(fs::write(file(), json!({"on": on, "key": key}).to_string())?)
}

/// IP deste computador na rede local. O connect em UDP só consulta a rota; nada é enviado.
fn address() -> R<Ipv4Addr> {
    #[cfg(debug_assertions)]
    if let Ok(ip) = std::env::var("LEITOR_IP") {
        return ip.parse().map_err(|_| E::Bad("LEITOR_IP inválido".into()));
    }
    let ip = UdpSocket::bind("0.0.0.0:0").and_then(|s| s.connect("192.0.2.1:9").and_then(|_| s.local_addr())).map_err(|_| E::Bad("Computador sem rede.".into()))?.ip();
    match ip {
        IpAddr::V4(ip) if home(IpAddr::V4(ip)) => Ok(ip),
        _ => bad("Este computador está direto na internet, sem roteador. Não é seguro ligar."),
    }
}
fn home(ip: IpAddr) -> bool {
    matches!(ip, IpAddr::V4(v) if v.is_private() || v.is_loopback() || v.is_link_local())
}

fn start() -> R<()> {
    let mut s = SERVER.lock().unwrap();
    if s.is_none() {
        let l = TcpListener::bind((address()?, PORT)).map_err(|e| E::Bad(format!("Não foi possível abrir na rede: {e}")))?;
        *s = Some((l.local_addr()?, http::serve(l, true)?));
    }
    Ok(())
}
fn stop() {
    if let Some((_, task)) = SERVER.lock().unwrap().take() {
        task.abort(); // conexões já abertas são recusadas em `allowed`
    }
}
pub fn on() -> bool {
    SERVER.lock().unwrap().is_some()
}

/// Volta a ligar se estava ligado quando o leitor fechou.
pub fn resume() -> R<()> {
    if config()?.0 { start() } else { Ok(()) }
}
pub fn set(on: bool, reset: bool) -> R<Value> {
    let key = if reset { new_key() } else { config()?.1 };
    if on { start()? } else { stop() }
    save(on, &key)?;
    status()
}

pub fn status() -> R<Value> {
    let Some(addr) = SERVER.lock().unwrap().as_ref().map(|s| s.0) else { return Ok(json!({"on": false})) };
    let url = format!("http://{addr}/entrar?k={}", config()?.1);
    let qr = qrcode::QrCode::with_error_correction_level(&url, qrcode::EcLevel::M).map_err(|e| E::Internal(e.to_string()))?;
    let svg = qr.render::<qrcode::render::svg::Color>().min_dimensions(260, 260).build();
    Ok(json!({"on": true, "url": url, "qr": format!("data:image/svg+xml;base64,{}", STANDARD.encode(svg)), "port": addr.port()}))
}

pub fn key_ok(key: &str) -> bool {
    let Ok((_, mine)) = config() else { return false };
    // tempo constante
    mine.len() == key.len() && mine.bytes().zip(key.bytes()).fold(0, |a, (x, y)| a | (x ^ y)) == 0
}
pub fn cookie() -> R<String> {
    Ok(format!("{COOKIE}={}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax", config()?.1))
}
/// Só aparelhos da rede local que já entraram com a chave.
pub fn allowed(client: IpAddr, cookies: &str) -> bool {
    on() && home(client) && cookies.split(';').filter_map(|c| c.trim().split_once('=')).any(|(k, v)| k == COOKIE && key_ok(v))
}

#[cfg(test)]
#[test]
fn so_rede_de_casa_e_chave_certa() {
    let (_, key) = config().unwrap();
    assert_eq!(config().unwrap().1, key);
    assert!(key_ok(&key) && !key_ok("") && !key_ok(&key[1..]) && !key_ok(&new_key()));
    let ip = |s: &str| s.parse().unwrap();
    assert!(home(ip("192.168.0.9")) && home(ip("10.1.1.1")) && !home(ip("8.8.8.8")) && !home(ip("2001:db8::1")));
    assert!(!allowed(ip("192.168.0.9"), &format!("{COOKIE}={key}"))); // desligado
}
