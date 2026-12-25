use std::io;
use std::process::ExitCode;

fn main() -> ExitCode {
    // No supported operation reads files, so no tree argument is accepted.
    if std::env::args_os().len() != 1 {
        eprintln!("usage: qv-rs-adapter  (JSON Lines on stdin/stdout, no arguments)");
        return ExitCode::from(2);
    }
    match quietvote_core::adapter::serve(io::stdin().lock(), io::stdout().lock()) {
        Ok(code) => ExitCode::from(code),
        Err(_) => {
            eprintln!("adapter stream failed");
            ExitCode::from(2)
        }
    }
}
