// Sem janela de console no app instalado.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod catalog;
mod dex;
mod finder;
mod http;
mod lan;
mod local;
mod news;
mod sources;
mod store;
mod taste;
mod util;
mod words;

use std::{error::Error, net::TcpListener, path::PathBuf};
use tauri::{menu::{Menu, MenuItem}, tray::{TrayIconBuilder, TrayIconEvent}, webview::NewWindowResponse, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_opener::OpenerExt;

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn Error>> {
    let path = app.path();
    let (mut data, mut lib) = (path.app_data_dir()?, path.document_dir()?.join("Leitor de mangá"));
    // testes com pasta própria, sem tocar nos dados reais
    if cfg!(debug_assertions) {
        if let Some(d) = std::env::var_os("LEITOR_DADOS") {
            data = PathBuf::from(d);
            lib = data.join("biblioteca");
        }
    }
    std::fs::create_dir_all(&data)?;
    std::fs::create_dir_all(&lib)?;
    let _ = util::DIRS.set(util::Dirs { data, lib, res: path.resource_dir()?.join("dados") });
    let fail = |e: util::E| std::io::Error::other(e.to_string());
    store::init().map_err(fail)?;
    // a porta fixa mantém as preferências da tela; se estiver ocupada, outra serve
    let listener = TcpListener::bind(("127.0.0.1", lan::PORT)).or_else(|_| TcpListener::bind(("127.0.0.1", 0)))?;
    let home = format!("http://{}/", listener.local_addr()?);
    #[cfg(debug_assertions)]
    println!("{home}");
    http::serve(listener, false).map_err(fail)?;
    std::thread::spawn(|| {
        for (what, r) in [("backup", backup::daily()), ("celular", lan::resume())] {
            if let Err(e) = r {
                eprintln!("{what}: {e}");
            }
        }
        news::watch();
    });

    let (opener, own) = (app.handle().clone(), home.clone());
    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(home.parse()?))
        .title("Leitor de mangá").inner_size(1280., 860.).min_inner_size(380., 560.).center()
        .on_navigation(move |u| u.as_str().starts_with(&own))
        // lojas e editoras abrem no navegador do usuário
        .on_new_window(move |u, _| {
            if matches!(u.scheme(), "https" | "http") {
                let _ = opener.opener().open_url(u.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        })
        .build()?;

    let menu = Menu::with_items(app, &[&MenuItem::with_id(app, "abrir", "Abrir", true, None::<&str>)?, &MenuItem::with_id(app, "sair", "Sair", true, None::<&str>)?])?;
    let mut tray = TrayIconBuilder::new().tooltip("Leitor de mangá").menu(&menu).show_menu_on_left_click(false)
        .on_menu_event(|app, e| if e.id() == "sair" { app.exit(0) } else { show(app) })
        .on_tray_icon_event(|t, e| if let TrayIconEvent::DoubleClick { .. } = e { show(t.app_handle()) });
    if let Some(i) = app.default_window_icon() {
        tray = tray.icon(i.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_opener::init())
        .setup(setup)
        .on_window_event(|w, e| {
            // com o celular ligado, fechar a janela não pode cortar a leitura: continua na bandeja
            if let WindowEvent::CloseRequested { api, .. } = e {
                if lan::on() {
                    api.prevent_close();
                    let _ = w.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("não foi possível abrir o leitor");
}
