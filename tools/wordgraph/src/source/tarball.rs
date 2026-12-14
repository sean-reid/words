use anyhow::{Result, bail};
use std::io::{self, Read};

const BLOCK: usize = 512;
const MAX_ENTRY: u64 = 16 << 20;

/// Calls `visit` with the path and contents of each regular file in a tar stream whose path satisfies `want`.
/// Pax global headers are skipped; per-entry pax headers and GNU long names, which rename the next entry,
/// are an error, as is any wanted entry over 16 MiB or a stream that ends before its zero block.
pub fn each_file(
    mut r: impl Read,
    want: impl Fn(&str) -> bool,
    mut visit: impl FnMut(&str, Vec<u8>) -> Result<()>,
) -> Result<()> {
    let mut header = [0u8; BLOCK];
    loop {
        if !read_block(&mut r, &mut header)? {
            bail!("tar stream ends without an end-of-archive block");
        }
        if header.iter().all(|&b| b == 0) {
            return Ok(());
        }
        let size = octal(&header[124..136])?;
        let padded = size.div_ceil(BLOCK as u64) * BLOCK as u64;
        let kind = header[156];
        if matches!(kind, b'x' | b'L' | b'K') {
            bail!("tar entry type {:?} renames the next entry", kind as char);
        }
        let path = path(&header)?;
        if matches!(kind, 0 | b'0') && want(&path) {
            if size > MAX_ENTRY {
                bail!("{path} is {size} bytes, over the {MAX_ENTRY} byte limit");
            }
            let mut body = Vec::new();
            r.by_ref().take(padded).read_to_end(&mut body)?;
            if body.len() as u64 != padded {
                bail!("tar stream ends inside {path}");
            }
            body.truncate(size as usize);
            visit(&path, body)?;
        } else if io::copy(&mut r.by_ref().take(padded), &mut io::sink())? != padded {
            bail!("tar stream ends inside {path}");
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
    let end = field.iter().position(|&b| b == 0).unwrap_or(field.len());
    let text = std::str::from_utf8(&field[..end])?;
    Ok(u64::from_str_radix(text.trim(), 8)?)
}

fn cstr(field: &[u8]) -> Result<String> {
    let end = field.iter().position(|&b| b == 0).unwrap_or(field.len());
    Ok(std::str::from_utf8(&field[..end])?.to_owned())
}

fn path(header: &[u8; BLOCK]) -> Result<String> {
    let name = cstr(&header[..100])?;
    if &header[257..262] == b"ustar" {
        let prefix = cstr(&header[345..500])?;
        if !prefix.is_empty() {
            return Ok(format!("{prefix}/{name}"));
        }
    }
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn header(name: &str, size: &str, kind: u8) -> Vec<u8> {
        let mut h = vec![0u8; BLOCK];
        h[..name.len()].copy_from_slice(name.as_bytes());
        h[124..124 + size.len()].copy_from_slice(size.as_bytes());
        h[156] = kind;
        h
    }

    fn entry(name: &str, kind: u8, body: &[u8]) -> Vec<u8> {
        let mut out = header(name, &format!("{:o}", body.len()), kind);
        out.extend_from_slice(body);
        out.resize(out.len().next_multiple_of(BLOCK), 0);
        out
    }

    fn file(name: &str, body: &[u8]) -> Vec<u8> {
        entry(name, b'0', body)
    }

    fn end() -> Vec<u8> {
        vec![0u8; 2 * BLOCK]
    }

    fn collect(tar: &[u8]) -> Result<Vec<(String, Vec<u8>)>> {
        let mut got = Vec::new();
        each_file(
            tar,
            |p| p.ends_with(".json"),
            |p, b| {
                got.push((p.to_string(), b));
                Ok(())
            },
        )?;
        Ok(got)
    }

    #[test]
    fn reads_wanted_files_and_skips_the_rest() {
        let mut tar = entry("pax_global_header", b'g', b"52 comment=0123456789\n");
        tar.extend(file("a/data/1.json", b"{}"));
        tar.extend(file("a/README.md", b"text"));
        tar.extend(file("a/data/2.json", &[b'x'; 700]));
        tar.extend(end());
        let got = collect(&tar).unwrap();
        let names: Vec<_> = got.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, ["a/data/1.json", "a/data/2.json"]);
        assert_eq!(got[1].1.len(), 700);
    }

    #[test]
    fn an_archive_of_only_the_end_marker_has_no_files() {
        assert!(collect(&end()).unwrap().is_empty());
    }

    #[test]
    fn a_stream_without_the_end_marker_is_an_error() {
        assert!(collect(&[]).is_err());
        assert!(collect(&file("a/data/1.json", b"{}")).is_err());
    }

    #[test]
    fn a_truncated_header_is_an_error() {
        let tar = file("a/data/1.json", b"{}");
        assert!(collect(&tar[..100]).is_err());
    }

    #[test]
    fn a_truncated_body_is_an_error() {
        let tar = file("a/data/1.json", &[b'x'; 600]);
        assert!(collect(&tar[..BLOCK + 100]).is_err());
        let skipped = file("a/skip.txt", &[b'x'; 600]);
        assert!(collect(&skipped[..BLOCK + 100]).is_err());
    }

    #[test]
    fn a_size_that_is_not_octal_is_an_error() {
        let tar = header("a/data/1.json", "12x4", b'0');
        assert!(collect(&tar).is_err());
    }

    #[test]
    fn a_size_over_the_limit_is_refused_before_reading() {
        let tar = header("a/data/1.json", &format!("{:o}", MAX_ENTRY + 1), b'0');
        let err = collect(&tar).unwrap_err().to_string();
        assert!(err.contains("limit"), "{err}");
    }

    #[test]
    fn entries_that_rename_the_next_one_are_an_error() {
        for kind in *b"xLK" {
            let mut tar = header("././@LongLink", "0", kind);
            tar.extend(file("a/data/1.json", b"{}"));
            assert!(collect(&tar).is_err(), "{}", kind as char);
        }
    }

    #[test]
    fn a_path_that_is_not_utf8_is_an_error() {
        let mut tar = file("a/data/1.json", b"{}");
        tar[3] = 0xff;
        assert!(collect(&tar).is_err());
    }
}
