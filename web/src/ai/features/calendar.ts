import { Schema, type FunctionCall, type Part } from 'firebase/ai';
import { monthGrid, ownerOn, type Custody, type Override, type Seat } from '@lowercase/shared';
import { cfg, fill } from '../../config/rc';
import { cloudBlocked } from '../router';
import type { AIResult, ProposalDraft, RequestedMode } from '../types';
import { cloudModel, errorNote, record } from './cloudChat';

export interface CalendarContext {
  custody: Custody;
  overrides: Override[];
  today: string;
  me: Seat;
  names: { a: string; b: string };
  kidNames: string[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const MAX_RANGE_DAYS = 62;

export const calendarTools = [
  {
    functionDeclarations: [
      {
        name: 'getSchedule',
        description: 'Who has the children on each day of a date range (inclusive). Dates are YYYY-MM-DD.',
        parameters: Schema.object({ properties: { from: Schema.string(), to: Schema.string() } }),
      },
      {
        name: 'proposeSwap',
        description:
          'Propose a custody trade: the user gives up `give` (a day they have the children) and takes `take` (a day the other parent has them). Creates a proposal the other parent must accept.',
        parameters: Schema.object({
          properties: { give: Schema.string(), take: Schema.string(), note: Schema.string() },
          optionalProperties: ['note'],
        }),
      },
      {
        name: 'addEvent',
        description: 'Propose a calendar event, e.g. a school concert or a dentist appointment. Creates a proposal the other parent must accept.',
        parameters: Schema.object({
          properties: { title: Schema.string(), date: Schema.string(), time: Schema.string(), child: Schema.string() },
          optionalProperties: ['time', 'child'],
        }),
      },
    ],
  },
];

function days(from: string, to: string): string[] {
  const out: string[] = [];
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let t = start; t <= end && out.length < MAX_RANGE_DAYS; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** Runs one tool call locally. Tools never change the schedule; they only produce proposals. */
export function runCalendarTool(call: FunctionCall, ctx: CalendarContext, proposals: ProposalDraft[]): object {
  const a = (call.args ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof a[k] === 'string' ? (a[k] as string).trim() : '');
  switch (call.name) {
    case 'getSchedule': {
      const from = str('from');
      const to = str('to');
      if (!DATE.test(from) || !DATE.test(to)) return { error: 'dates must be YYYY-MM-DD' };
      return { days: days(from, to).map((d) => ({ date: d, with: ctx.names[ownerOn(d, ctx.custody, ctx.overrides)] })) };
    }
    case 'proposeSwap': {
      const give = str('give');
      const take = str('take');
      if (!DATE.test(give) || !DATE.test(take)) return { error: 'dates must be YYYY-MM-DD' };
      if (ownerOn(give, ctx.custody, ctx.overrides) !== ctx.me) return { error: `${give} is not ${ctx.names[ctx.me]}'s day` };
      if (ownerOn(take, ctx.custody, ctx.overrides) === ctx.me) return { error: `${take} is already ${ctx.names[ctx.me]}'s day` };
      const payload: Record<string, string> = { give, take };
      if (str('note')) payload.note = str('note').slice(0, 300);
      proposals.push({ type: 'swap', payload });
      return { proposed: true, waitingFor: ctx.names[ctx.me === 'a' ? 'b' : 'a'] };
    }
    case 'addEvent': {
      const title = str('title');
      const date = str('date');
      if (!title || !DATE.test(date)) return { error: 'title and YYYY-MM-DD date are required' };
      const payload: Record<string, string> = { title: title.slice(0, 200), date };
      if (TIME.test(str('time'))) payload.time = str('time');
      if (str('child')) payload.child = str('child').slice(0, 100);
      proposals.push({ type: 'event', payload });
      return { proposed: true };
    }
    default:
      return { error: `unknown tool ${call.name}` };
  }
}

/** Natural-language calendar requests, answered in the cloud with function calling. */
export async function askCalendar(question: string, ctx: CalendarContext): Promise<AIResult<{ proposals: ProposalDraft[]; answer: string }>> {
  const requested = cfg('mode_calendar') as RequestedMode;
  const blocked = cloudBlocked();
  if (blocked) {
    const r = { source: 'RULES' as const, latencyMs: 0, model: 'none', leftDevice: null, note: `${blocked}: use the swap form` };
    record('calendar', requested, r);
    return { data: null, ...r };
  }
  const month = monthGrid(Number(ctx.today.slice(0, 4)), Number(ctx.today.slice(5, 7)), ctx.custody, ctx.overrides);
  const system = fill(cfg('prompt_calendar'), { today: ctx.today, me: ctx.names[ctx.me] }) +
    `\nChildren: ${ctx.kidNames.join(', ')}. Handoffs at ${ctx.custody.handoffTime}. This month starts with ${ctx.names[month[0]?.owner ?? 'a']}.`;
  const { model, name } = cloudModel('only_in_cloud', {
    modelKey: 'model_main',
    systemInstruction: system,
    tools: calendarTools,
    generationConfig: { maxOutputTokens: 400 },
  });
  const proposals: ProposalDraft[] = [];
  const t0 = performance.now();
  try {
    const chat = model.startChat();
    let res = await chat.sendMessage(question);
    for (let round = 0; round < 4; round++) {
      const calls = res.response.functionCalls() ?? [];
      if (calls.length === 0) break;
      const parts: Part[] = calls.map((c) => ({ type: 'functionResponse', functionResponse: { name: c.name, response: runCalendarTool(c, ctx, proposals) } }));
      res = await chat.sendMessage(parts);
    }
    const answer = res.response.text().trim();
    const r = {
      source: 'IN_CLOUD' as const,
      latencyMs: Math.round(performance.now() - t0),
      model: name,
      leftDevice: 'your question and the custody days the model asked for',
    };
    record('calendar', requested, r);
    return { data: { proposals, answer }, ...r };
  } catch (e) {
    const r = { source: 'IN_CLOUD' as const, latencyMs: Math.round(performance.now() - t0), model: name, leftDevice: null, note: errorNote(e) };
    record('calendar', requested, r);
    return { data: null, ...r };
  }
}
