//! Case pipeline orchestration (domain + store + optional LLM).
//!
//! 分区模块（`relations` / `ideas` / `meeting` / `share_ops`）对实现做语义分组，
//! 便于导航与单测；公开 API 仍从 `crate::services::*` 导出。

#[path = "_impl.rs"]
mod impl_;

pub mod ideas;
pub mod meeting;
pub mod relations;
pub mod share_ops;

pub use impl_::*;
