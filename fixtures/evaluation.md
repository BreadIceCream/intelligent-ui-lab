```js live
const [jobs, setJobs] = useState(100);
const [view, setView] = useState("性能对比");
const [day, setDay] = useState("2026-12-26");
const [data, setData] = useState(true);
const [api, setApi] = useState(false);
const [index, setIndex] = useState(false);
const [budget, setBudget] = useState(true);
const [note, setNote] = useState("");
const done = [data, api, index, budget].filter(item => item).length;
const cost = jobs * 168 / 1000;
const costPrecision = 2;
const summary = day + " · " + jobs + " 项任务 · $" + formatNumber(cost, costPrecision) + " · " + done + "/4 完成";
```
<Card gap="lg">
  <Row align="center" wrap>
    <Row align="center" justify="start" gap="sm">
      <Icon name="flask" label="实验" tile size="lg" />
      <Box gap="none">
        <Heading level={1} content="Agent Evaluation Lab" />
        <Text color="secondary" size="sm">AI Agent 实验与性能评估</Text>
      </Box>
    </Row>
    <Badge tone="info" content="模拟环境" />
  </Row>
  <Divider />
  <Box gap="md">
    <Heading content="实验概览" />
    <Grid columns={2} gap="sm">
      <Card gap="sm">
        <Row justify="start" align="center" gap="sm">
          <Icon name="target" label="目标" size="sm" color="secondary" />
          <Text color="secondary" size="sm">任务解决率</Text>
        </Row>
        <Value emphasis value={77} unit="%" tone="success" />
        <Text size="sm" color="secondary">基础方案 64%</Text>
        <Progress label="解决率" value={77} tone="success" showLabel={false} size="sm" />
      </Card>
      <Card gap="sm">
        <Row justify="start" align="center" gap="sm">
          <Icon name="wallet" label="预算" size="sm" color="secondary" />
          <Text color="secondary" size="sm">预计运行成本</Text>
        </Row>
        <Value value={cost} precision={costPrecision} prefix="$" emphasis />
        <Badge dot tone={cost > 30 ? "warning" : "success"} content={cost > 30 ? "超出预算" : "预算充足"} />
      </Card>
    </Grid>
    <Slider label="测试任务数量" min={10} max={500} step={10} value={jobs} onChange={setJobs} />
    <Text size="sm" color="secondary">每项任务 $0.168，预算 $30。解决率取自下方固定样本。</Text>
  </Box>
  <Divider />
  <Box gap="md">
    <Row justify="start" align="center" gap="sm">
      <Icon name="chart" label="分析" size="lg" />
      <Heading content="性能分析" />
    </Row>
    <SegmentedControl label="分析视图" options={["性能对比","成本构成","执行架构"]} value={view} onChange={setView} />
    <Show when={view === "性能对比"}>
      <LineChart label="各版本解决率" labels={["V1","V2","V3","V4","V5"]} values={[42,50,53,60,64]} seriesName="Baseline" compareName="Memory Agent" compareValues={[48,58,67,73,77]} unit="%" />
    </Show>
    <Show when={view === "成本构成"}>
      <DonutChart label="每 100 项任务的费用" labels={["基础运行","检索","重排","验证"]} values={[13.8,1,2,0]} unit="美元" />
    </Show>
    <Show when={view === "执行架构"}>
      <Diagram label="任务处理流程" levels={[["任务描述"],["Agent"],["检索","重排","验证"],["结果输出"]]} edges={[["任务描述","Agent"],["Agent","检索"],["Agent","重排"],["Agent","验证"],["检索","结果输出"],["重排","结果输出"],["验证","结果输出"]]} tone="accent" />
    </Show>
  </Box>
  <Divider />
  <Box gap="sm">
    <Row align="center" wrap>
      <Heading content="实验准备清单" />
      <Badge content={done + "/4 完成"} />
    </Row>
    <Progress label="准备进度" value={done * 25} tone="success" size="sm" showLabel={false} />
    <Checkbox label="准备 Benchmark 数据集" checked={data} onChange={setData} strikeThrough />
    <Checkbox label="配置 Agent 与 API" checked={api} onChange={setApi} strikeThrough />
    <Checkbox label="验证检索索引" checked={index} onChange={setIndex} strikeThrough />
    <Checkbox label="确认运行预算" checked={budget} onChange={setBudget} strikeThrough />
  </Box>
  <Divider />
  <Box gap="md">
    <Heading content="实验记录" />
    <DatePicker label="计划执行日期" value={day} onChange={setDay} />
    <Textarea label="实验备注" placeholder="记录实验假设、变量控制或待验证的问题…" value={note} onChange={setNote} />
    <Text size="sm" content={summary} />
    <Row align="center" wrap>
      <Button label="重置" icon="reset" variant="secondary" onClick={() => {
        setJobs(100);
        setDay("2026-12-26");
        setView("性能对比");
        setData(true);
        setApi(false);
        setIndex(false);
        setBudget(true);
        setNote("");
      }} />
      <CopyButton label="复制摘要" text={note ? summary + "\n" + note : summary} />
    </Row>
  </Box>
</Card>
