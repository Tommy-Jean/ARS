// Capture remains under the eye toggle. Send only when the question could need the display.
export function wantsScreen(question: string): boolean {
  const q = question.toLowerCase().trim();
  return /\b(?:my screen|on (?:the|this|my) screen|what (?:am i|are we) (?:seeing|looking at)|what (?:do you|can you) see|look at (?:this|that|my)|(?:this|that) (?:screen|window|page|video|image|diagram|button|menu|error|website|message|setting|option|icon)|where (?:do|should|can) i (?:click|find)|(?:circle|highlight|point (?:at|to)) (?:this|that|the|where)|on (?:my|the) desktop|à l'écran|mon écran|ce bouton)\b/i.test(q)
    || /^(?:what (?:is|are|does)|explain|describe|identify|show me|comment|c'est quoi) (?:this|that|these|those|ça)(?:[?.! ]|$)/i.test(q)
    // "Can you explain what is on my page?" (Tommy on a Wikipedia page, 2026-12-19: no screenshot went, so no marks).
    || /\b(?:my|this|that|the current) (?:page|tab|article|pdf|document|doc|browser|website|site|code|file|equation|formula|graph|chart|paragraph|section|problem|exercise|question here|homework|slide|wiki(?:pedia)?(?: page| article)?)\b/i.test(q)
    || /\bwhat(?:'s| is| are)? (?:on|in) (?:my|the|this) (?:page|screen|tab|window)\b/i.test(q)
    || /\bthe wiki(?:pedia)? (?:page|article)\b/i.test(q)
    || /\b(?:explain|help me with|what does) (?:this|that|it) (?:mean|here|part|bit|one)\b/i.test(q)
    || /\b(?:right here|over here|up here|down here|on here|on the left|on the right)\b/i.test(q);
}

/** Right after ARS opened a page, "what did this man do?" is about that page (Tommy, 2026-12-19:
 *  no screenshot went, so it answered from memory without marking the page). */
export function refersToOpenedPage(question: string): boolean {
  return /\b(?:this|that|these|those|he|she|him|her|his|hers|they|them|their|it|its|here|there|the (?:page|article|site|video|guy|man|woman|person))\b/i.test(question);
}
