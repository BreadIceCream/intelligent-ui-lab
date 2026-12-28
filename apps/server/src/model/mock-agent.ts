import type { OutputBlock } from './formats';

export const agentSections: (OutputBlock & { chunks: number; interactionPoint?: boolean })[] = [
  {
    kind: 'md', chunks: 9,
    body: '智能体会围绕一个目标反复观察、判断和行动。以处理一封例会改期邮件为例。',
  },
  {
    kind: 'jsx', chunks: 9,
    body: `<Card title="目标：改期例会" surface="subtle" gap="sm">
  <Text content="原定周三的例会需要改到周四上午。对方还没给具体时间。" />
</Card>`,
  },
  {
    kind: 'js', chunks: 10,
    body: `const [step, setStep] = useState(0);
const feedback = [
  "读到改期请求，记下原安排和对方希望的日期。",
  "周四上午有多个时段，先问对方几点方便。",
  "正在起草一条简短回复，询问具体时间。",
  "本地草稿已就绪，等你确认。",
][step];
const progress = [0, 33, 67, 100][step];
const ready = step === 3;`,
  },
  {
    kind: 'jsx', chunks: 18, interactionPoint: true,
    body: `<Card title="工作步骤" gap="md">
  <Row align="center" justify="start" gap="sm" wrap>
    <Badge content="观察" tone={step === 0 ? "info" : "neutral"} dot={step === 0} />
    <Badge content="决策" tone={step === 1 ? "info" : "neutral"} dot={step === 1} />
    <Badge content="执行" tone={step === 2 ? "info" : "neutral"} dot={step === 2} />
    <Badge content="完成" tone={ready ? "success" : "neutral"} dot={ready} />
  </Row>
  <Progress label="改期处理进度" value={progress} tone="accent" showLabel={false} />
  <Text content={feedback} />
  <Row wrap gap="sm" justify="start">
    <Button label="执行下一步" icon="arrow-right" onClick={() => setStep(Math.min(step + 1, 3))} disabled={ready} />
    <Button label="重置" variant="secondary" onClick={() => setStep(0)} />
  </Row>
  <Show when={ready}>
    <Box padding="sm" gap="sm" radius="sm" surface="subtle">
      <Text content="本地回复草稿" weight="semibold" />
      <Text content="收到，周四上午您方便几点开始？确认后我会更新会议邀请。" />
    </Box>
  </Show>
</Card>`,
  },
  {
    kind: 'jsx', chunks: 20,
    body: `<Grid columns={3} gap="sm">
  <Card title="记忆" gap="sm">
    <Row align="center" justify="start" gap="sm">
      <Icon name="book" label="上下文" size="sm" color="secondary" tile />
      <Text content="保留原安排和改期要求。" color="secondary" />
    </Row>
  </Card>
  <Card title="推理" gap="sm">
    <Row align="center" justify="start" gap="sm">
      <Icon name="target" label="判断" size="sm" color="accent" tile />
      <Text content="发现缺少具体时间，先询问。" color="secondary" />
    </Row>
  </Card>
  <Card title="工具" gap="sm">
    <Row align="center" justify="start" gap="sm">
      <Icon name="mail" label="邮件" size="sm" color="success" tile />
      <Text content="准备一条待确认的本地草稿。" color="secondary" />
    </Row>
  </Card>
</Grid>`,
  },
  {
    kind: 'md', chunks: 10,
    body: '实际改期时，先等对方确认具体时间，再把新安排写进日历。',
  },
];
