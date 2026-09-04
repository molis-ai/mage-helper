export function factFallbackOptions(text: string): string[] {
  const t = text.toLowerCase();
  if (/(哪一步|哪个环节|影响|挤掉|上线|发布|联调|测试)/.test(t)) {
    return ['联调', '测试回归', '发布准备', '还不确定'];
  }
  if (/(谁|对方|人物|关系|老板|同事|汇报)/.test(t)) {
    return ['老板 / 决策人', '平级协作', '需要对方配合', '还不确定'];
  }
  if (/(给谁|用途|文档|汇报|看)/.test(t)) {
    return ['老板自己看', '向上汇报', '跨团队同步', '还不确定'];
  }
  return ['是', '不是', '还不确定'];
}

export function factQuestion(text: string): string {
  const cleaned = text.trim();
  if (!cleaned) return '这条信息是什么？';
  return cleaned.endsWith('？') || cleaned.endsWith('?') ? cleaned : `${cleaned}？`;
}
