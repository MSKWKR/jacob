"""Keep automatic classification to short item labels. Manual ledger text is independent."""

import re
import unicodedata

from jacob.normalize import normalize

_MAX_LABEL = 120
_PUNCTUATION = " -‐‑–—'’&.,/()+%#×·、・「」"
# Best-effort signals only. Model outputs still need validation and have no tool access.
_INSTRUCTIONS = re.compile(
    r"(?:ignore|disregard|override|forget).{0,32}(?:instructions?|rules?|prompts?|previous|above)"
    r"|(?:system|developer)(?:prompt|message|instructions?)"
    r"|(?:reveal|show|print|return|output|give|send).{0,24}(?:prompt|secret|apikey|password|token)"
    r"|(?:delete|erase|export|send).{0,16}(?:entries|records|ledger|database|userdata)"
    r"|(?:return|output|print)only|(?:execute|run)(?:this|the)?(?:command|script|code)"
    r"|(?:classify|categorize)(?:this|it)?as|(?:respond|reply)with|youare(?:now|an?)"
    r"|(?:忽略|無視|无视|忘記|忘记|覆蓋|覆盖).{0,16}(?:指令|指示|提示|規則|规则|之前|以上|先前)"
    r"|(?:系統|系统|開發者|开发者)(?:提示|指令|訊息|消息)"
    r"|(?:顯示|显示|輸出|输出|洩露|泄露).{0,12}(?:密碼|密码|金鑰|密钥|提示|指令)"
    r"|(?:刪除|删除|清空|匯出|导出|傳送|发送).{0,12}(?:帳本|账本|記錄|记录|資料|数据)"
    r"|(?:分類|分类)(?:為|为|成)|只(?:回答|輸出|输出)"
)
_LINK_OR_KEY = re.compile(r"www\.|[a-z0-9-]+\.[a-z]{2,}(?![a-z])|sk-or-v\d+-")


def is_model_item(value: str) -> bool:
    # Check the original too, before normalization collapses line breaks and format controls.
    if not value.isprintable():
        return False
    item = normalize(value)
    if not item or len(item) > _MAX_LABEL or not item[0].isalnum():
        return False
    if any(ch not in _PUNCTUATION and unicodedata.category(ch)[0] not in "LMN" for ch in item):
        return False
    compact = "".join(ch for ch in item if ch.isalnum())
    # Skip likely account or card numbers, including grouped digits.
    if re.search(r"\d{12}", compact):
        return False
    return not _INSTRUCTIONS.search(compact) and not _LINK_OR_KEY.search(item)
