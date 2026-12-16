fn main() {
    println!("cargo:rerun-if-changed=icon.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").unwrap() == "windows" {
        winresource::WindowsResource::new()
            .set_icon("icon.ico")
            .set("ProductName", "ProximityMusic")
            .set("FileDescription", "ProximityMusic")
            .compile()
            .unwrap();
    }
}
