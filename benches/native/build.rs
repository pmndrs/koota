//! Compiles Flecs and the scenarios written with its C++ API. The Rust bindings are not used, since
//! they only work with run time access checks turned on.

use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let scenarios =
        ["squads", "items", "movement", "actor_parts"].map(|name| format!("src/{name}/flecs.cpp"));
    println!("cargo:rerun-if-changed=src/common.h");
    for file in &scenarios {
        println!("cargo:rerun-if-changed={file}");
    }
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    for file in ["flecs.c", "flecs.h"] {
        if out.join(file).exists() {
            continue;
        }
        // The commit of v4.2.0
        let url = format!(
            "https://raw.githubusercontent.com/SanderMertens/flecs/6566d4b7bdc597d0b74d5e0a4104d4ae6ac49402/distr/{file}"
        );
        let partial = out.join(format!("{file}.partial"));
        let status = Command::new("curl")
            .args(["-sSfL", &url, "-o"])
            .arg(&partial)
            .status();
        assert!(
            status.expect("curl is needed to fetch Flecs").success(),
            "could not fetch {url}"
        );
        std::fs::rename(partial, out.join(file)).unwrap();
    }
    let build = |cpp: bool| {
        let mut build = cc::Build::new();
        build.cpp(cpp).include(&out).opt_level(3).warnings(false);
        // Compilers for ARM fuse a multiply with an add, which would change the checksums.
        build.define("NDEBUG", None).flag("-ffp-contract=off");
        build
    };
    build(true)
        .std("c++17")
        .files(&scenarios)
        .compile("scenarios");
    build(false)
        .std("gnu99")
        .file(out.join("flecs.c"))
        .compile("flecs");
}
