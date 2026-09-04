//! Case pipeline orchestration (domain + store + optional LLM).
//!
//! 按职责拆分：`common` 存储辅助、`prompts` 上下文拼装、`ops` 命令、`tests` 单测。
//! 对外仍从 `crate::services::*` 导出，调用方不必改路径。

mod common;
mod ops;
mod prompts;

pub use common::*;
pub use ops::*;
pub use prompts::*;

#[cfg(test)]
mod tests;
