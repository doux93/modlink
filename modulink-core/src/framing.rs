//! Incremental CR/LF framing. Never treat a tail of an oversized line as a final.
const LIMIT: usize = 64 * 1024;
#[derive(Default)]
pub struct LineDecoder {
    bytes: Vec<u8>,
    discard: bool,
}
impl LineDecoder {
    pub fn push(&mut self, input: &[u8], mut emit: impl FnMut(Result<String, ()>)) {
        for &b in input {
            match b {
                b'\r' | b'\n' => {
                    self.discard = false;
                    if !self.bytes.is_empty() {
                        emit(Ok(String::from_utf8_lossy(&self.bytes).into_owned()));
                        self.bytes.clear();
                    }
                }
                _ if self.discard => {}
                _ if self.bytes.len() == LIMIT => {
                    self.bytes.clear();
                    self.discard = true;
                    emit(Err(()));
                }
                _ => self.bytes.push(b),
            }
        }
    }
    // Only the modem prompt can be emitted without a delimiter. A delayed
    // read must never cut a UTF-8 sequence or turn an "OK..." prefix into OK.
    pub fn prompt(&mut self) -> Option<String> {
        if self.bytes.trim_ascii() == b">" {
            let prompt = String::from_utf8_lossy(&self.bytes).into_owned();
            self.bytes.clear();
            Some(prompt)
        } else {
            None
        }
    }
    pub fn tail(&mut self) -> Option<String> {
        (!self.bytes.is_empty())
            .then(|| String::from_utf8_lossy(&std::mem::take(&mut self.bytes)).into_owned())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_split_preserves_unicode_and_multiple_lines() {
        let input = "\r\n+CSQ: 测试\r\nOK\n".as_bytes();
        for split in 0..=input.len() {
            let mut decoder = LineDecoder::default();
            let mut out = vec![];
            decoder.push(&input[..split], |x| out.push(x.unwrap()));
            assert!(decoder.prompt().is_none());
            decoder.push(&input[split..], |x| out.push(x.unwrap()));
            assert_eq!(out, ["+CSQ: 测试", "OK"]);
        }
    }
    #[test]
    fn drops_oversized_line_until_terminator_then_accepts_prompt() {
        let mut d = LineDecoder::default();
        let mut out = vec![];
        d.push(&vec![1; LIMIT + 10], |x| out.push(x));
        d.push(b"OK\rERROR\n> ", |x| out.push(x));
        assert_eq!(out, [Err(()), Ok("ERROR".into())]);
        assert_eq!(d.prompt().as_deref(), Some("> "));
        assert!(d.tail().is_none());
    }
}
