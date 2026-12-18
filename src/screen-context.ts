// Capture remains under the eye toggle. Send only when the question could need the display.
export function wantsScreen(question: string): boolean {
  const q = question.toLowerCase().trim();
  return /\b(?:my screen|on (?:the|this|my) screen|what (?:am i|are we) (?:seeing|looking at)|what (?:do you|can you) see|look at (?:this|that|my)|(?:this|that) (?:screen|window|page|video|image|diagram|button|menu|error|website|message|setting|option|icon)|where (?:do|should|can) i (?:click|find)|(?:circle|highlight|point (?:at|to)) (?:this|that|the|where)|on (?:my|the) desktop|à l'écran|mon écran|ce bouton)\b/i.test(q)
    || /^(?:what (?:is|are|does)|explain|describe|identify|show me|comment|c'est quoi) (?:this|that|these|those|ça)(?:[?.! ]|$)/i.test(q);
}
