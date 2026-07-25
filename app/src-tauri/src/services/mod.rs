//! Case pipeline orchestration (domain + store + optional LLM).
//!
//! 公开 API 从 `crate::services::*` 导出（`_impl` 为实现体）。
//! 按领域拆分请直接改 `_impl` 或新增真实实现模块，勿再加空 re-export 壳。

#[path = "_impl.rs"]
mod impl_;

pub use impl_::*;
