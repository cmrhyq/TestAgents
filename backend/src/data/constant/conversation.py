"""会话标题相关常量。"""

# 输入截断兜底标题的最大字符数；LLM 标题使用 config.title.max_chars
TITLE_FALLBACK_MAX_CHARS = 30

# 没有可用输入时的占位标题
TITLE_EMPTY_FALLBACK = "新对话"

# 标题 prompt 中首条指令的截断长度，避免把超长 prompt 全量送给标题模型
TITLE_PROMPT_INSTRUCTION_MAX_CHARS = 500

# 标题模型的输出上限与随机度：标题很短，32 tokens 足够且能兜住跑偏
TITLE_MAX_TOKENS = 32
TITLE_TEMPERATURE = 0.2

# 模型常见的标题前缀，清洗时剥掉
TITLE_PROMPT_PREFIXES = ("标题：", "标题:", "title:", "Title:")

# 清洗时从首尾剥离的引号、书名号与括号
TITLE_STRIP_CHARS = " \t\r\n\"'`“”‘’《》【】[]()（）"

# 清洗时从末尾剥离的标点
TITLE_TRAILING_PUNCT = "。．.：:；;，,"

# 标题 prompt 模板，占位符由 title_generator 填充
TITLE_SYSTEM_PROMPT = (
    "你是会话标题生成器。用与用户指令相同的语言，输出一个不超过 {max_chars} 个字符的标题。"
    "只输出标题本身：不要引号、书名号、句号、序号、前缀或解释；标题应概括任务对象与动作。"
)
TITLE_USER_PROMPT = "空间：{space_name}｜模式：{mode}｜指令：{instruction}"
