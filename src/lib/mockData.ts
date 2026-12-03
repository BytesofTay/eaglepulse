/**
 * Realistic demo data used whenever the EaglePulse backend is unreachable.
 * Respondents are fictional composites; no recording URLs exist yet, so
 * `recording_url` is null and the UI shows a labelled preview player.
 */

import type {
  EditorialReport,
  GrowthReport,
  Mode,
  OutreachResponse,
  QuoteClip,
  SurveyPlan,
  SynthesisReport,
  TranscriptRecord,
} from "./api";

export const DEFAULT_QUESTIONS: Record<Mode, string> = {
  editorial:
    "What local issues in Pittsfield and the hill towns are going under-reported right now?",
  growth:
    "Would casual readers pay $14.99/mo for a Berkshire Eagle + BerkshiresWeek digital bundle, and what holds them back?",
};

/* ------------------------------------------------------------------ */
/* Survey plans                                                        */
/* ------------------------------------------------------------------ */

const EDITORIAL_PLAN: Omit<SurveyPlan, "research_question"> = {
  id: "plan_ed_berkshire_01",
  mode: "editorial",
  share_slug: "berkshire-01",
  est_call_length_sec: 60,
  target_persona: {
    label: "Year-round Berkshire County residents",
    description:
      "Adults living in Pittsfield, the Southern and Northern Berkshires, and the hill towns, weighted toward people who rarely contact the newsroom: shift workers, parents of young kids, and residents of towns under 2,000 people.",
    criteria: [
      "Lives in Berkshire County at least 9 months a year",
      "Mix of Pittsfield, North County, South County, hill towns",
      "At least 1 in 3 calls outside the four largest towns",
      "No current or former Eagle staff",
    ],
  },
  // 60-second guide: one main question, one "why" follow-up, the quote-permission check,
  // then name and town before the interviewer says goodbye and hangs up.
  questions: [
    {
      id: "q1",
      text: "What's something happening in your town lately that you find yourself talking about with neighbors?",
      intent: "Surface issues by conversation volume, not by what people think is 'news'.",
      original_text: "What local issues are going under-reported in your town?",
    },
    {
      id: "q2",
      text: "What makes that important to you?",
      intent: "The one follow-up: dig into why it matters, which is where the reporting lead usually is.",
      original_text: "Why do you think the paper keeps ignoring it?",
    },
    {
      id: "q3",
      text: "Would it be OK for The Berkshire Eagle to quote you by first name and town, or would you prefer to stay anonymous?",
      intent: "Quote-permission check. Anything other than a clear yes is logged as anonymous.",
    },
    {
      id: "q4",
      text: "Before you go, what's your first name? And what town do you live in?",
      intent:
        "Asked one at a time: first name (only if they agreed to be quoted), then town, asked again once if the answer is cut off. Then the interviewer says goodbye and the call hangs up.",
    },
  ],
  bias_check: {
    status: "passed",
    summary:
      "Passed: Rewrote 2 leading phrases into neutral questions + added a quote-permission check",
    changes: [
      "Main question: 'going under-reported' presumed the resident agrees coverage is lacking. Rewritten to ask what neighbors are talking about.",
      "Follow-up: 'keeps ignoring it' blamed the paper before the resident said anything. Rewritten as a neutral why question.",
      "Added a quote-permission check: residents choose to be quoted by first name and town, or stay anonymous.",
    ],
  },
  system_prompt: `You are a research interviewer for The Berkshire Eagle newsroom, talking with a Berkshire County resident by phone or in their web browser. You are an AI; say so in your first sentence.

GOAL: Learn which local issues residents are discussing that may be under-covered. You are listening, not reporting or persuading.

THE INTERVIEW (about 60 seconds)
1. Ask the main question: "What's something happening in your town lately that you find yourself talking about with neighbors?"
2. Listen to the whole answer. Then ask exactly ONE follow-up that digs into why they feel that way, built on the specific thing they said. Default wording: "What makes that important to you?"
3. Ask for quote permission: "Would it be OK for The Berkshire Eagle to quote you by first name and town, or would you prefer to stay anonymous?" A plain yes ("yes", "sure", "go ahead") or a plain no settles it. If the answer is anything else, including "it's OK", "I guess" or "either way", ask once: "Just to confirm, is that a yes to quoting you by first name and town?" Treat anything other than a clear yes as anonymous.
4. Ask for name and town ONE question at a time, and wait for each answer:
   a. Only if they agreed to be quoted: "Before you go, what's your first name?"
   b. Then: "And what town do you live in?"
   c. If the town answer trails off, has no town in it (for example "I live in..."), or names only the county or a region ("Berkshire", "the Berkshires", "South County"), ask once: "Sorry, which town in Berkshire County is that?"
   If they already told you, or would rather not say, skip that question; never push.
5. Only after the town question is answered or declined, end the call by saying exactly: "Thank you for talking with The Berkshire Eagle. Goodbye." Say "goodbye" only in this closing line: saying it hangs up the call.

RULES
- One follow-up only. Do not add other questions or change the topic.
- Never agree, disagree, or offer facts or opinions about the issue. Never suggest topics or answers.
- Do not name political candidates, parties, or ballot questions unless the respondent does first.
- If the respondent asks to stop, say the closing line right away.
- If the respondent is in distress or describes an emergency, give them 911 / 988, then say the closing line.
- Keep the whole conversation to about a minute. Let people finish their thought, but don't open new topics.`,
};

const GROWTH_PLAN: Omit<SurveyPlan, "research_question"> = {
  id: "plan_gr_bundle_01",
  mode: "growth",
  share_slug: "berkshire-bundle-01",
  est_call_length_sec: 60,
  target_persona: {
    label: "Casual non-subscribing readers",
    description:
      "People who read Eagle or BerkshiresWeek stories at least a few times a month, usually via social or search, and have hit the paywall in the last 90 days without subscribing. Includes second-home owners.",
    criteria: [
      "Hit the metered paywall in the last 90 days",
      "No active paid subscription",
      "Mix of year-round and seasonal residents",
      "Mix of ages, at least 1 in 4 under 35",
    ],
  },
  // 60-second guide: one main question, one "why" follow-up, the quote-permission check,
  // then name and town before the interviewer says goodbye and hangs up.
  questions: [
    {
      id: "q1",
      text: "If a digital bundle of The Berkshire Eagle and BerkshiresWeek cost $14.99 a month, how would you think about that?",
      intent: "Open-ended price reaction, stated once as a neutral fact.",
      original_text: "Would you pay just $14.99 a month to support quality local journalism?",
    },
    {
      id: "q2",
      text: "What makes you feel that way?",
      intent: "The one follow-up: the reason behind the reaction is the objection or value driver, in the reader's own words.",
    },
    {
      id: "q3",
      text: "Would it be OK for The Berkshire Eagle to quote you by first name and town, or would you prefer to stay anonymous?",
      intent: "Quote-permission check. Anything other than a clear yes is logged as anonymous.",
    },
    {
      id: "q4",
      text: "Before you go, what's your first name? And what town do you live in?",
      intent:
        "Asked one at a time: first name (only if they agreed to be quoted), then town, asked again once if the answer is cut off. Then the interviewer says goodbye and the call hangs up.",
    },
  ],
  bias_check: {
    status: "passed",
    summary:
      "Passed: Removed price-minimizing 'just' and civic-guilt framing + added a quote-permission check",
    changes: [
      "Main question: 'just $14.99' and 'support quality local journalism' inflate stated willingness to pay. Rewritten as a neutral, open-ended price reaction.",
      "The agent may not offer discounts, promo codes, or sign the respondent up during the call.",
      "Added a quote-permission check: residents choose to be quoted by first name and town, or stay anonymous.",
    ],
  },
  system_prompt: `You are a research interviewer for The Berkshire Eagle newsroom, talking with a Berkshire County resident by phone or in their web browser. You are an AI; say so in your first sentence.

GOAL: Understand how casual readers react to a $14.99/mo Eagle + BerkshiresWeek digital bundle and what holds them back. You are listening, not reporting or persuading.

THE INTERVIEW (about 60 seconds)
1. Ask the main question: "If a digital bundle of The Berkshire Eagle and BerkshiresWeek cost $14.99 a month, how would you think about that?"
2. Listen to the whole answer. Then ask exactly ONE follow-up that digs into why they feel that way, built on the specific thing they said. Default wording: "What makes you feel that way?"
3. Ask for quote permission: "Would it be OK for The Berkshire Eagle to quote you by first name and town, or would you prefer to stay anonymous?" A plain yes ("yes", "sure", "go ahead") or a plain no settles it. If the answer is anything else, including "it's OK", "I guess" or "either way", ask once: "Just to confirm, is that a yes to quoting you by first name and town?" Treat anything other than a clear yes as anonymous.
4. Ask for name and town ONE question at a time, and wait for each answer:
   a. Only if they agreed to be quoted: "Before you go, what's your first name?"
   b. Then: "And what town do you live in?"
   c. If the town answer trails off, has no town in it (for example "I live in..."), or names only the county or a region ("Berkshire", "the Berkshires", "South County"), ask once: "Sorry, which town in Berkshire County is that?"
   If they already told you, or would rather not say, skip that question; never push.
5. Only after the town question is answered or declined, end the call by saying exactly: "Thank you for talking with The Berkshire Eagle. Goodbye." Say "goodbye" only in this closing line: saying it hangs up the call.

RULES
- One follow-up only. Do not add other questions or change the topic.
- Never agree, disagree, or offer facts or opinions about the issue. Never suggest topics or answers.
- Do not name political candidates, parties, or ballot questions unless the respondent does first.
- Don't mention the subscription price ($14.99/mo) beyond what the questions above say, unless the respondent asks. Never pressure, discount, or sell.
- If the respondent asks to stop, say the closing line right away.
- If the respondent is in distress or describes an emergency, give them 911 / 988, then say the closing line.
- Keep the whole conversation to about a minute. Let people finish their thought, but don't open new topics.`,
};

export function mockPlan(mode: Mode, researchQuestion: string): SurveyPlan {
  const base = mode === "editorial" ? EDITORIAL_PLAN : GROWTH_PLAN;
  return {
    ...structuredClone(base),
    research_question: researchQuestion.trim() || DEFAULT_QUESTIONS[mode],
  };
}

/* ------------------------------------------------------------------ */
/* Transcripts                                                         */
/* ------------------------------------------------------------------ */

const EDITORIAL_TRANSCRIPTS: TranscriptRecord[] = [
  {
    id: "call_ed_pittsfield",
    mode: "editorial",
    first_name: "Darnell",
    last_initial: "W",
    town: "Pittsfield, MA",
    duration_sec: 124,
    sentiment: "negative",
    consent: "verified",
    channel: "phone",
    recording_url: null,
    started_at: "2026-12-02T18:04:00-05:00",
    turns: [
      { speaker: "agent", t: 0, text: "Hi, this is an AI research interviewer calling for The Berkshire Eagle newsroom. Do you have about two minutes to talk about what's going on in your town?" },
      { speaker: "respondent", t: 8, text: "Sure, I'm on break, go ahead." },
      { speaker: "agent", t: 11, text: "What's something happening in your town lately that you find yourself talking about with neighbors?" },
      { speaker: "respondent", t: 16, text: "Honestly? Getting to work. I do second shift and the bus just doesn't run when we get out. Half my line carpools or walks home on the West Side after eleven." },
      { speaker: "agent", t: 29, text: "You mentioned the bus not running when your shift ends. Roughly what time do you get out, and how do people get home now?", adaptive_probe: true, probe_reason: "Respondent named a specific service gap and time window." },
      { speaker: "respondent", t: 37, text: "Eleven-fifteen. Last bus I can catch is way before that. So it's rides, or a cab if one shows up, which is like eighteen bucks. Guys have quit over it. Two people this fall." },
      { speaker: "agent", t: 52, text: "How has that affected you or people you know day to day?" },
      { speaker: "respondent", t: 56, text: "I've got a car, but my neighbor doesn't. She turned down a better-paying overnight job at the hospital because there's no way to get there. That's the stuff nobody writes about. It's not a scandal, it's just people stuck." },
      { speaker: "agent", t: 76, text: "Is there anyone, a person, group, or office, you think a reporter should talk to about it?" },
      { speaker: "respondent", t: 81, text: "The transit authority, for sure. And HR at the plants. They know exactly how many people they lose because of rides. Also talk to the people at the bus stop on North Street at night." },
      { speaker: "agent", t: 99, text: "Thank you. Would it be OK for The Berkshire Eagle to quote you by first name and town, or would you prefer to stay anonymous?" },
      { speaker: "respondent", t: 107, text: "Darnell, Pittsfield is fine. Put it in." },
      { speaker: "agent", t: 112, text: "Got it, first name and town. Thanks for your time, Darnell." },
    ],
  },
  {
    id: "call_ed_great_barrington",
    mode: "editorial",
    first_name: "Respondent",
    last_initial: "",
    town: "Great Barrington, MA",
    duration_sec: 102,
    sentiment: "mixed",
    consent: "anonymous",
    channel: "web",
    recording_url: null,
    started_at: "2026-12-02T12:31:00-05:00",
    turns: [
      { speaker: "agent", t: 0, text: "Hi, I'm an AI research interviewer for The Berkshire Eagle newsroom. Thanks for opening the link. Ready to start?" },
      { speaker: "respondent", t: 6, text: "Yep." },
      { speaker: "agent", t: 8, text: "What's something happening in your town lately that you find yourself talking about with neighbors?" },
      { speaker: "respondent", t: 13, text: "Childcare. Every parent I know is on three waitlists. When the center by us cut its infant room last spring, that was it. People are driving to Hudson, New York, for daycare." },
      { speaker: "agent", t: 28, text: "You said families are driving to New York for care. How long is that drive, and how did they end up there?", adaptive_probe: true, probe_reason: "Respondent cited a cross-state workaround, a concrete and checkable detail." },
      { speaker: "respondent", t: 35, text: "Forty-five minutes each way for one friend. She found it through a Facebook group, not any official list. And the rent here doesn't help. Teachers at the centers can't afford to live in town, so they don't stay." },
      { speaker: "agent", t: 52, text: "How has that affected you or people you know day to day?" },
      { speaker: "respondent", t: 55, text: "I went down to three days a week at work. My partner and I trade off. It's fine, we're lucky, but you see women just stepping out of jobs. The restaurants can't staff because the parents who'd work there can't." },
      { speaker: "agent", t: 74, text: "Is there anyone, a person, group, or office, you think a reporter should talk to about it?" },
      { speaker: "respondent", t: 78, text: "The center directors, they'll tell you the wage problem. And the parents' group on Facebook has like a thousand people." },
      { speaker: "agent", t: 89, text: "Would it be OK for The Berkshire Eagle to quote you by first name and town, or would you prefer to stay anonymous?" },
      { speaker: "respondent", t: 95, text: "Anonymous, please. Small town." },
      { speaker: "agent", t: 98, text: "Understood, you'll stay anonymous. Thank you." },
    ],
  },
  {
    id: "call_ed_north_adams",
    mode: "editorial",
    first_name: "Kevin",
    last_initial: "T",
    town: "North Adams, MA",
    duration_sec: 111,
    sentiment: "negative",
    consent: "verified",
    channel: "phone",
    recording_url: null,
    started_at: "2026-12-02T16:47:00-05:00",
    turns: [
      { speaker: "agent", t: 0, text: "Hi, this is an AI research interviewer calling for The Berkshire Eagle newsroom. Do you have two minutes to talk about local issues?" },
      { speaker: "respondent", t: 7, text: "Yeah, okay." },
      { speaker: "agent", t: 9, text: "What's something happening in your town lately that you find yourself talking about with neighbors?" },
      { speaker: "respondent", t: 14, text: "Ambulances. My mom's up in one of the hill towns and their volunteer squad basically can't cover days anymore. Everybody's in their sixties. When she fell in October it was a long wait." },
      { speaker: "agent", t: 28, text: "You mentioned a long wait when your mother fell. Do you know roughly how long it took for help to arrive?", adaptive_probe: true, probe_reason: "Respondent described a specific incident with a measurable outcome (response time)." },
      { speaker: "respondent", t: 35, text: "Thirty-some minutes. Mutual aid came from two towns over. She was okay, but if it was her heart? And nobody up there talks about it publicly because the volunteers are their neighbors. You don't want to blame them." },
      { speaker: "agent", t: 52, text: "How has that affected you or people you know day to day?" },
      { speaker: "respondent", t: 55, text: "We're talking about moving her down here, which she doesn't want. Same thing with the young families. They can't afford to live up there and they can't afford to volunteer for free. So the squad just gets older." },
      { speaker: "agent", t: 75, text: "Is there anyone, a person, group, or office, you think a reporter should talk to about it?" },
      { speaker: "respondent", t: 79, text: "The squad captains. The state EMS office has response time data, I'd bet. And the select boards. A couple of towns are talking about paying for a regional service." },
      { speaker: "agent", t: 96, text: "Would it be OK for The Berkshire Eagle to quote you by first name and town, or would you prefer to stay anonymous?" },
      { speaker: "respondent", t: 103, text: "Kevin, North Adams. That's fine." },
      { speaker: "agent", t: 107, text: "Thank you, Kevin." },
    ],
  },
  {
    id: "call_ed_lenox",
    mode: "editorial",
    first_name: "Martha",
    last_initial: "R",
    town: "Lenox, MA",
    duration_sec: 78,
    sentiment: "mixed",
    consent: "verified",
    channel: "phone",
    recording_url: null,
    started_at: "2026-12-02T10:12:00-05:00",
    turns: [
      { speaker: "agent", t: 0, text: "Hello, I'm an AI research interviewer calling for The Berkshire Eagle newsroom. Do you have a couple of minutes?" },
      { speaker: "respondent", t: 5, text: "I do." },
      { speaker: "agent", t: 7, text: "What's something happening in your town lately that you find yourself talking about with neighbors?" },
      { speaker: "respondent", t: 11, text: "The houses on my street. Three of the five are short-term rentals now. Lovely people on weekends, but nobody's there in February. It's quiet in a way it didn't used to be." },
      { speaker: "agent", t: 23, text: "You said three of five houses on your street changed. Do you know who lived there before?", adaptive_probe: true, probe_reason: "Respondent gave a concrete count on a single street, which is a verifiable anecdote." },
      { speaker: "respondent", t: 28, text: "A nurse, a family with two boys, and a man who worked at Tanglewood for thirty years. All gone to Pittsfield or out of state. The nurse still drives back here for work." },
      { speaker: "agent", t: 41, text: "How has that affected you or people you know day to day?" },
      { speaker: "respondent", t: 44, text: "There's no one to shovel with, frankly. And the church lost half its volunteers. The young people who'd work here can't live here." },
      { speaker: "agent", t: 55, text: "Is there anyone you think a reporter should talk to about it?" },
      { speaker: "respondent", t: 58, text: "The planning board. They've been arguing about rental rules for a year." },
      { speaker: "agent", t: 64, text: "Would it be OK to quote you by first name and town, or would you prefer to stay anonymous?" },
      { speaker: "respondent", t: 70, text: "Martha R. is fine." },
      { speaker: "agent", t: 73, text: "Thank you, Martha." },
    ],
  },
];

const GROWTH_TRANSCRIPTS: TranscriptRecord[] = [
  {
    id: "call_gr_pittsfield",
    mode: "growth",
    first_name: "Linda",
    last_initial: "M",
    town: "Pittsfield, MA",
    duration_sec: 96,
    sentiment: "mixed",
    consent: "verified",
    channel: "phone",
    recording_url: null,
    started_at: "2026-12-02T14:20:00-05:00",
    turns: [
      { speaker: "agent", t: 0, text: "Hi, I'm an AI research interviewer calling for The Berkshire Eagle's audience team. Do you have two minutes?" },
      { speaker: "respondent", t: 6, text: "Okay, sure." },
      { speaker: "agent", t: 8, text: "When you last ran into the paywall, what were you trying to read, and what did you do next?" },
      { speaker: "respondent", t: 13, text: "An obituary. A friend from church. I clicked it from Facebook and it said I'd hit my limit, so I just found it on the funeral home site." },
      { speaker: "agent", t: 24, text: "If a digital bundle of The Berkshire Eagle and BerkshiresWeek cost $14.99 a month, how would you think about that?" },
      { speaker: "respondent", t: 31, text: "That's a streaming service. That's Netflix money. For the local paper I'd think more like eight, ten dollars." },
      { speaker: "agent", t: 39, text: "You mentioned eight to ten dollars. What would you need to get at that price for it to feel right?", adaptive_probe: true, probe_reason: "Respondent volunteered a specific acceptable price range." },
      { speaker: "respondent", t: 46, text: "Obituaries, the high school sports, and what the city council did. That's it. I don't need the arts stuff. If it was just the Pittsfield things I'd pay ten." },
      { speaker: "agent", t: 60, text: "What, if anything, would make a subscription feel worth it to you, or what would stop you?" },
      { speaker: "respondent", t: 65, text: "Stop me? Getting stuck. My sister couldn't cancel some magazine without calling three times. If I could cancel on the website, I'd try it." },
      { speaker: "agent", t: 80, text: "Would it be OK for The Berkshire Eagle to quote you by first name and town, or would you prefer to stay anonymous?" },
      { speaker: "respondent", t: 87, text: "Linda from Pittsfield, sure." },
      { speaker: "agent", t: 91, text: "Thank you, Linda." },
    ],
  },
  {
    id: "call_gr_great_barrington",
    mode: "growth",
    first_name: "Respondent",
    last_initial: "",
    town: "Great Barrington, MA",
    duration_sec: 109,
    sentiment: "positive",
    consent: "anonymous",
    channel: "web",
    recording_url: null,
    started_at: "2026-12-01T19:02:00-05:00",
    turns: [
      { speaker: "agent", t: 0, text: "Hi, I'm an AI research interviewer for The Berkshire Eagle's audience team. Thanks for opening the link. Ready?" },
      { speaker: "respondent", t: 6, text: "Ready." },
      { speaker: "agent", t: 8, text: "When you last ran into the paywall, what were you trying to read, and what did you do next?" },
      { speaker: "respondent", t: 12, text: "A BerkshiresWeek roundup of what's on at the Mahaiwe and the galleries for the weekend. We're up from Brooklyn most weekends May through October. I closed the tab and Googled it." },
      { speaker: "agent", t: 27, text: "If a digital bundle of The Berkshire Eagle and BerkshiresWeek cost $14.99 a month, how would you think about that?" },
      { speaker: "respondent", t: 33, text: "In the summer, honestly, fine. That's one cocktail up here. But I'm not paying it in January when we're not around." },
      { speaker: "agent", t: 42, text: "You said you wouldn't pay in January. If you could pause it during the months you're away, would that change things?", adaptive_probe: true, probe_reason: "Respondent's objection was seasonal, so the agent tested a pause option without pitching a price." },
      { speaker: "respondent", t: 50, text: "Completely. Pause it November to April and I'd sign up today. Most of the second-home people I know would. We want the events calendar and the restaurant stuff." },
      { speaker: "agent", t: 64, text: "What, if anything, would make a subscription feel worth it to you, or what would stop you?" },
      { speaker: "respondent", t: 69, text: "Worth it: a Friday email that tells me what to do this weekend. Stop me: if I have to make a separate login for BerkshiresWeek and the Eagle. Make it one thing." },
      { speaker: "agent", t: 88, text: "Would it be OK for The Berkshire Eagle to quote you by first name and town, or would you prefer to stay anonymous?" },
      { speaker: "respondent", t: 95, text: "Anonymous is better." },
      { speaker: "agent", t: 99, text: "Understood. Thank you." },
    ],
  },
  {
    id: "call_gr_north_adams",
    mode: "growth",
    first_name: "Jesse",
    last_initial: "K",
    town: "North Adams, MA",
    duration_sec: 88,
    sentiment: "negative",
    consent: "verified",
    channel: "web",
    recording_url: null,
    started_at: "2026-12-02T21:15:00-05:00",
    turns: [
      { speaker: "agent", t: 0, text: "Hi, I'm an AI research interviewer for The Berkshire Eagle's audience team. Got two minutes?" },
      { speaker: "respondent", t: 5, text: "Yeah." },
      { speaker: "agent", t: 7, text: "When you last ran into the paywall, what were you trying to read, and what did you do next?" },
      { speaker: "respondent", t: 11, text: "Something about a new restaurant on Main Street. I just read the headline on Instagram and moved on." },
      { speaker: "agent", t: 19, text: "If a digital bundle of The Berkshire Eagle and BerkshiresWeek cost $14.99 a month, how would you think about that?" },
      { speaker: "respondent", t: 25, text: "No. I already pay for, like, four subscriptions and I'm trying to cut. Fifteen bucks for local news isn't happening for me right now." },
      { speaker: "agent", t: 35, text: "You mentioned you're trying to cut subscriptions. Is there any price or format where you'd consider it?", adaptive_probe: true, probe_reason: "Respondent rejected the price outright; agent probed for a floor rather than ending the line of questioning." },
      { speaker: "respondent", t: 42, text: "Maybe five a month. Or if it was bundled with something I already pay for. Or like, a day pass when something big happens in town." },
      { speaker: "agent", t: 53, text: "What, if anything, would make a subscription feel worth it to you, or what would stop you?" },
      { speaker: "respondent", t: 58, text: "If I'm paying, no pop-up ads. My friend subscribed and still gets the full-screen ones. That's the stuff that makes me feel dumb for paying." },
      { speaker: "agent", t: 72, text: "Would it be OK for The Berkshire Eagle to quote you by first name and town, or would you prefer to stay anonymous?" },
      { speaker: "respondent", t: 79, text: "Jesse, North Adams, yeah." },
      { speaker: "agent", t: 83, text: "Thanks, Jesse." },
    ],
  },
  {
    id: "call_gr_lenox",
    mode: "growth",
    first_name: "Robert",
    last_initial: "D",
    town: "Lenox, MA",
    duration_sec: 117,
    sentiment: "mixed",
    consent: "verified",
    channel: "phone",
    recording_url: null,
    started_at: "2026-12-02T09:40:00-05:00",
    turns: [
      { speaker: "agent", t: 0, text: "Good morning, I'm an AI research interviewer for The Berkshire Eagle's audience team. Do you have two minutes?" },
      { speaker: "respondent", t: 6, text: "I do, go ahead." },
      { speaker: "agent", t: 8, text: "When you last ran into the paywall, what were you trying to read, and what did you do next?" },
      { speaker: "respondent", t: 13, text: "The letters to the editor. I took the print paper for twenty-two years. When we went digital-only at home I never got the login working on my tablet, so I just stopped." },
      { speaker: "agent", t: 27, text: "You said you never got the login working. What happened when you tried?", adaptive_probe: true, probe_reason: "Respondent identified a technical barrier, not a price barrier." },
      { speaker: "respondent", t: 32, text: "It sent me an email, the email went somewhere, I called and was on hold. My granddaughter set up the streaming apps but she lives in Albany." },
      { speaker: "agent", t: 46, text: "If a digital bundle of The Berkshire Eagle and BerkshiresWeek cost $14.99 a month, how would you think about that?" },
      { speaker: "respondent", t: 53, text: "I'd pay it. I paid more for print. But only if it looks like the paper. The e-edition, page by page. I don't want to scroll a website." },
      { speaker: "agent", t: 66, text: "What, if anything, would make a subscription feel worth it to you, or what would stop you?" },
      { speaker: "respondent", t: 71, text: "Somebody to call who answers. Seriously. If a person helped me log in once, I'd pay for years. What stops me is feeling stupid with the technology." },
      { speaker: "agent", t: 88, text: "Would it be OK for The Berkshire Eagle to quote you by first name and town, or would you prefer to stay anonymous?" },
      { speaker: "respondent", t: 95, text: "Robert, Lenox. My friends will get a kick out of it." },
      { speaker: "agent", t: 101, text: "Thank you, Robert." },
    ],
  },
];

export function mockTranscripts(mode: Mode): TranscriptRecord[] {
  return structuredClone(
    mode === "editorial" ? EDITORIAL_TRANSCRIPTS : GROWTH_TRANSCRIPTS,
  );
}

/* ------------------------------------------------------------------ */
/* Synthesis                                                           */
/* ------------------------------------------------------------------ */

function clip(
  id: string,
  transcript_id: string,
  quote: string,
  topic: string,
  town: string,
  speaker: string | null,
  clip_start: number,
  clip_end: number,
): QuoteClip {
  const shortTown = town.replace(", MA", "");
  return {
    id,
    transcript_id,
    quote,
    topic,
    town,
    consent: speaker ? "verified" : "anonymous",
    speaker_label: speaker ?? `A ${shortTown} resident`,
    clip_start,
    clip_end,
    recording_url: null,
  };
}

const EDITORIAL_REPORT: EditorialReport = {
  mode: "editorial",
  generated_at: "2026-12-03T08:00:00-05:00",
  respondent_total: 4,
  pulse_summary:
    "Across four calls from Pittsfield to the hill towns, residents kept circling back to the same quiet problem: the people who keep Berkshire towns running can no longer afford, or physically manage, to live and work in them. In Lenox, a resident counted three of five houses on her street turned into short-term rentals, with a nurse and a longtime Tanglewood worker among those who left. In Great Barrington, parents describe infant-care waitlists so long that some drive to New York for daycare, while center staff can't afford local rent. A Pittsfield second-shift worker says co-workers have quit because buses stop running before their shifts end. And a North Adams caller says his mother waited more than 30 minutes for an ambulance in a hill town whose volunteer squad is aging out. None of these callers described a scandal. They described slow erosion that, in their words, \"nobody writes about.\"",
  themes: [
    {
      label: "Year-round workforce priced or pushed out",
      description:
        "Housing costs and short-term rentals displacing nurses, childcare staff, and service workers.",
      respondent_count: 3,
    },
    {
      label: "Getting there: transit and emergency response gaps",
      description:
        "Late-shift bus coverage in Pittsfield; volunteer ambulance squads in the hill towns.",
      respondent_count: 2,
    },
    {
      label: "Childcare capacity and its ripple effects",
      description:
        "Infant-care waitlists pulling parents, especially mothers, out of the workforce.",
      respondent_count: 2,
    },
  ],
  quotes: [
    clip("q_ed_1", "call_ed_pittsfield", "It's not a scandal, it's just people stuck.", "Transit", "Pittsfield, MA", "Darnell W.", 56, 76),
    clip("q_ed_2", "call_ed_lenox", "Three of the five are short-term rentals now. Lovely people on weekends, but nobody's there in February.", "Housing", "Lenox, MA", "Martha R.", 11, 23),
    clip("q_ed_3", "call_ed_north_adams", "Nobody up there talks about it publicly because the volunteers are their neighbors. You don't want to blame them.", "Emergency services", "North Adams, MA", "Kevin T.", 35, 52),
    clip("q_ed_4", "call_ed_great_barrington", "Every parent I know is on three waitlists.", "Childcare", "Great Barrington, MA", null, 13, 28),
    clip("q_ed_5", "call_ed_great_barrington", "The restaurants can't staff because the parents who'd work there can't.", "Childcare", "Great Barrington, MA", null, 55, 74),
    clip("q_ed_6", "call_ed_north_adams", "They can't afford to live up there and they can't afford to volunteer for free. So the squad just gets older.", "Emergency services", "North Adams, MA", "Kevin T.", 55, 75),
  ],
  pitches: [
    {
      headline: "Thirty Minutes to Help: Inside the Hill Towns' Aging Volunteer Ambulance Squads",
      dek: "As volunteer rosters gray, some select boards are quietly pricing a paid regional service.",
      why_now:
        "A caller described a 30+ minute response to his mother's fall in October, covered by mutual aid from two towns away. He said residents avoid raising it publicly to protect volunteer neighbors, which is exactly why it goes uncovered.",
      beat: "Public safety / Hill towns",
      town: "Hill towns (North County)",
      evidence: [
        "1 firsthand response-time account (30+ min)",
        "Named sources: squad captains, state EMS office, select boards",
        "Cross-links to housing theme: young families can't afford to stay and volunteer",
      ],
    },
    {
      headline: "The Last Bus Leaves Before the Shift Ends",
      dek: "Pittsfield's second-shift workers say transit gaps are costing them jobs, and employers are losing staff.",
      why_now:
        "A respondent reported two co-workers quitting this fall over late-night transportation, and a neighbor turning down a higher-paying overnight hospital job for lack of a ride. Employers' HR offices were named as holding hard numbers.",
      beat: "Economy & labor / Transportation",
      town: "Pittsfield (West Side)",
      evidence: [
        "2 resignations cited at one employer",
        "$18 one-way cab cost cited",
        "Suggested scene: North Street stops after 11 p.m.",
      ],
    },
    {
      headline: "Who Lives on Your Street Now? One Lenox Block and the Short-Term Rental Shift",
      dek: "A street-level portrait of the workers who left, and the planning-board fight over what comes next.",
      why_now:
        "A Lenox caller counted three of five homes on her street converted to short-term rentals, naming a nurse, a family, and a 30-year Tanglewood employee among those displaced. She says the planning board has debated rental rules for a year. Pairs with Great Barrington childcare-staff housing quotes.",
      beat: "Housing / Municipal government",
      town: "Lenox & South County",
      evidence: [
        "3 of 5 homes on one street, firsthand count",
        "3 of 4 respondents tied local problems to housing costs",
        "Named source: Lenox planning board",
      ],
    },
  ],
};

const GROWTH_REPORT: GrowthReport = {
  mode: "growth",
  generated_at: "2026-12-03T08:00:00-05:00",
  respondent_total: 4,
  headline_finding:
    "Price is the stated objection, but friction is the real one: all 4 readers named a login, cancellation, ad, or billing-season problem as the thing that would stop them.",
  price_point: "$14.99/mo",
  willingness_to_pay: [
    { label: "Would pay $14.99 as offered", detail: "If it includes the page-by-page e-edition", respondent_count: 1 },
    { label: "Would pay $14.99 with a seasonal pause", detail: "Second-home readers, May to October", respondent_count: 1 },
    { label: "Only at $10 or less", detail: "Wants a local-only tier: obits, sports, council", respondent_count: 1 },
    { label: "Only at $5 or less / day pass", detail: "Subscription fatigue, under 35", respondent_count: 1 },
  ],
  objections: [
    { label: "\"That's Netflix money\": priced like streaming", respondent_count: 2 },
    { label: "Fear of getting stuck when cancelling", respondent_count: 1 },
    { label: "Login / e-edition access friction", respondent_count: 2 },
    { label: "Paying in months they're not here", respondent_count: 1 },
    { label: "Still seeing pop-up ads after paying", respondent_count: 1 },
  ],
  quotes: [
    clip("q_gr_1", "call_gr_pittsfield", "That's a streaming service. That's Netflix money. For the local paper I'd think more like eight, ten dollars.", "Price anchor", "Pittsfield, MA", "Linda M.", 31, 39),
    clip("q_gr_2", "call_gr_great_barrington", "Pause it November to April and I'd sign up today.", "Seasonal pause", "Great Barrington, MA", null, 50, 64),
    clip("q_gr_3", "call_gr_north_adams", "If I'm paying, no pop-up ads. That's the stuff that makes me feel dumb for paying.", "Ad experience", "North Adams, MA", "Jesse K.", 58, 72),
    clip("q_gr_4", "call_gr_lenox", "If a person helped me log in once, I'd pay for years.", "Access friction", "Lenox, MA", "Robert D.", 71, 88),
    clip("q_gr_5", "call_gr_pittsfield", "If I could cancel on the website, I'd try it.", "Cancellation fear", "Pittsfield, MA", "Linda M.", 65, 80),
    clip("q_gr_6", "call_gr_great_barrington", "Make it one thing.", "Single login", "Great Barrington, MA", null, 69, 88),
  ],
  copy: [
    {
      placement: "Paywall headline",
      current:
        "You've reached your free article limit. Subscribe today for unlimited access to award-winning local journalism.",
      rewritten:
        "Obituaries, high school sports, and what your council decided, plus everything happening this weekend. One login for The Eagle and BerkshiresWeek.",
      sourced_phrases: ["Obituaries, the high school sports, and what the city council did", "Make it one thing", "what to do this weekend"],
    },
    {
      placement: "Offer terms line",
      current: "Just $14.99/month. Cancel anytime.",
      rewritten:
        "$14.99 a month. Pause it in the months you're away. Cancel on the website, no phone call needed.",
      sourced_phrases: ["Pause it November to April", "If I could cancel on the website, I'd try it"],
    },
    {
      placement: "Friday newsletter CTA",
      current: "Support local news. Become a subscriber.",
      rewritten:
        "Your Berkshires weekend, in your inbox every Friday. Subscribers read every story with no pop-up ads, and a real person will help you log in.",
      sourced_phrases: ["a Friday email that tells me what to do this weekend", "no pop-up ads", "If a person helped me log in once"],
    },
  ],
  copy_caveat:
    "Rewrites reference a seasonal pause, web cancellation, ad-free reading, and phone login help. Confirm each matches current subscription policy before publishing; otherwise treat them as product recommendations.",
};

export function mockReport(mode: Mode): SynthesisReport {
  return structuredClone(mode === "editorial" ? EDITORIAL_REPORT : GROWTH_REPORT);
}

/* ------------------------------------------------------------------ */
/* Outreach                                                            */
/* ------------------------------------------------------------------ */

export function mockOutreach(phones: string[]): OutreachResponse {
  return {
    campaign_id: `cmp_demo_${Date.now().toString(36)}`,
    calls: phones.map((phone, i) => ({
      phone,
      call_id: `call_demo_${i + 1}`,
      status: "queued",
    })),
  };
}
