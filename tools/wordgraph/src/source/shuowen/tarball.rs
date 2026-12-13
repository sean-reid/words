use anyhow::{Result, bail};
use std::io::{self, Read};

const BLOCK: usize = 512;

/// Calls `visit` with the path and contents of each regular file in a tar stream whose path satisfies `want`.
pub fn each_file(
    mut r: impl Read,
    want: impl Fn(&str) -> bool,
    mut visit: impl FnMut(&str, Vec<u8>) -> Result<()>,
) -> Result<()> {
    let mut header = [0u8; BLOCK];
    loop {
        if !read_block(&mut r, &mut header)? || header.iter().all(|&b| b == 0) {
            return Ok(());
        }
        let size = octal(&header[124..136])?;
        let padded = size.div_ceil(BLOCK as u64) * BLOCK as u64;
        let regular = matches!(header[156], 0 | b'0');
        let path = path(&header);
        if regular && want(&path) {
            let mut body = vec![0u8; padded as usize];
            r.read_exact(&mut body)?;
            body.truncate(size as usize);
            visit(&path, body)?;
        } else {
            io::copy(&mut r.by_ref().take(padded), &mut io::sink())?;
        }
    }
}

fn read_block(r: &mut impl Read, buf: &mut [u8; BLOCK]) -> Result<bool> {
    let mut got = 0;
    while got < BLOCK {
        match r.read(&mut buf[got..])? {
            0 if got == 0 => return Ok(false),
            0 => bail!("tar stream ends inside a header"),
            n => got += n,
        }
    }
    Ok(true)
}

fn octal(field: &[u8]) -> Result<u64> {
    if field[0] & 0x80 != 0 {
        bail!("tar sizes in base 256 are not supported");
    }
    let text = field
        .iter()
        .take_while(|&&b| b != 0)
        .map(|&b| b as char)
        .collect::<String>();
    Ok(u64::from_str_radix(text.trim(), 8)?)
}

fn cstr(field: &[u8]) -> String {
    let end = field.iter().position(|&b| b == 0).unwrap_or(field.len());
    String::from_utf8_lossy(&field[..end]).into_owned()
}

fn path(header: &[u8; BLOCK]) -> String {
    let name = cstr(&header[..100]);
    if &header[257..262] == b"ustar" {
        let prefix = cstr(&header[345..500]);
        if !prefix.is_empty() {
            return format!("{prefix}/{name}");
        }
    }
    name
}
