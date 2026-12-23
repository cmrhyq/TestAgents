"""导入预览会话表 - 暂存两阶段导入的解析结果与生命周期。"""

from __future__ import annotations

from sqlalchemy import ForeignKey, Index, Integer, Text
from sqlalchemy.orm import Mapped, mapped_column

from src.data.models.base import Base, local_now
from src.utils.id import next_id


class ImportPreview(Base):
    """导入预览会话。

    解析出的规范中间表示（IR）体积可能较大，正文以 JSON 文件存于 ``payload_path``，
    本表只存 token、状态与摘要等小字段。token 绑定空间且带过期时间。
    """

    __tablename__ = "import_preview"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False, default=next_id)
    token: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    space_id: Mapped[int] = mapped_column(Integer, ForeignKey("space.id", ondelete="CASCADE"), nullable=False)
    filename: Mapped[str] = mapped_column(Text, nullable=False)
    # pending / committing / committed / cancelled
    status: Mapped[str] = mapped_column(Text, nullable=False, default="pending")
    # 文档元信息与统计的 JSON 字符串，列表页无需读取完整 IR
    summary_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    payload_path: Mapped[str] = mapped_column(Text, nullable=False)
    expires_at: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[str] = mapped_column(Text, nullable=False, default=local_now)
    updated_at: Mapped[str] = mapped_column(Text, nullable=False, default=local_now)

    __table_args__ = (
        Index("idx_import_preview_space", "space_id"),
        Index("idx_import_preview_expires", "expires_at"),
    )
