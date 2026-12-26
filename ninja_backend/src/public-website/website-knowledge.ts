// Content derived from the client's nine-topic work order and existing public
// Setup Guide / Features pages. Conditional capabilities, never quoted prices.
export const WEBSITE_GUIDES = [
 {id:'automate', title:'Explore what you can automate', keywords:'automation workflows example reply capture follow up', text:'For example, an incoming website inquiry about a consultation can be answered from approved business information. If the visitor requests a follow-up and supplies their contact details, the AI creates or updates the lead and pipeline record. The configured workflow can follow up through the connected channel and, if appointment booking is enabled, offer available times and book the confirmed slot.', url:'/features'},
 {id:'whatsapp', title:'Connect your WhatsApp', keywords:'whatsapp qr twilio connect message incoming replies disconnected troubleshoot', text:'Sign in, open Apps & Integrations or Conversations, and connect a supported WhatsApp account using the connection option available in your workspace. Complete the provider authorization or QR pairing; then send a test message to the connected number and verify the inbound message and reply in Conversations. If disconnected, reconnect and check connection status. Availability depends on your configuration.', url:'/setup-guide'},
 {id:'connect', title:'Connect your website and CRM', keywords:'website widget integration crm conversation lead pipeline website button', text:'Connect the website to the workspace on the server and configure the AI Agent with approved business information. The floating assistant saves inquiries in Conversations. When a visitor requests follow-up and provides contact details, it can create or update the lead and pipeline record. Test the button and confirm every record appears in the assigned workspace.', url:'/setup-guide'},
 {id:'answers', title:'See how AI answers customer questions', keywords:'answer knowledge base faq ai agent questions account private troubleshooting', text:'The AI Agent answers using approved product, help and business information. For example, it can explain how to connect WhatsApp and point to the setup guide. If a feature, price or account-specific requirement cannot be confirmed, it should say so and offer a team handoff. Private billing and account information requires sign-in or verified support.', url:'/features'},
 {id:'leads', title:'Turn inquiries into leads in your pipeline', keywords:'lead leads pipeline deal contact details name email import', text:'When someone requests sales or setup follow-up, collect their name, reply email and a short description. Reuse already supplied details. The workspace creates or updates a lead and its linked pipeline record, records the inquiry source and request type, and keeps subsequent replies in the thread.', url:'/features'},
 {id:'followup', title:'See how AI follows up with leads', keywords:'follow up follow-up stop automation sequence stages', text:'Follow-ups use the configured connected channel and workflow, with timing and stage conditions set by the workspace. A reply can update the existing lead or stage. Stop the sequence when its exit condition is met, the recipient opts out, or a staff member takes over. Check the automation configuration before enabling it.', url:'/features'},
 {id:'appointments', title:'See how AI books appointments automatically', keywords:'appointment calendar booking schedule consultation slots availability confirm', text:'With appointment automation enabled, the AI checks the connected Calendar and appointment rules, offers available times, and books only after the visitor confirms a slot. The booking is linked to the conversation and lead or support request. Confirmation and a pipeline stage update follow the configured rules. If human approval is required, the request remains pending.', url:'/setup-guide'},
 {id:'setup', title:'Get help setting everything up', keywords:'setup team onboarding configure install service help account login', text:'Our team can help connect your website, CRM, WhatsApp and Calendar, configure approved knowledge and workflows, and test the inquiry-to-appointment flow. Request setup assistance with your name, reply email and a brief description of what you need. For access issues, sign in or request support; never share passwords.', url:'/setup-guide'},
 {id:'modernize', title:'Modernize your website for AI', keywords:'modernize website upgrade redesign service website url improvements', text:'Our website services can assess an existing website, plan improvements and connect it to the AI Agent and CRM. For a follow-up, provide your website URL and describe what you want to improve. The team can confirm the scope and pricing after review.', url:'/web-solutions'}
] as const;

export const unknownAnswer = 'I cannot confirm that from the approved information available. I can collect a request for the team to review. Please do not share passwords, payment details or other sensitive account information.';
export const accountQuestion = (q:string) => /\b(my|our)\s+(account|invoice|bill|payment|subscription|card|password|balance)\b|\b(card number|password reset|billing details|account details)\b/i.test(q);
export function matchingGuides(q:string) {
 const words = q.toLowerCase().match(/[a-z]{3,}/g) || [];
 const stop = new Set(['what','how','can','the','you','your','and','with','for','does','about','help','please','see','get']);
 return WEBSITE_GUIDES.map(g=>({g, score:[...new Set(words.filter(w=>!stop.has(w)))].filter(w=>(g.title+' '+g.keywords).toLowerCase().includes(w)).length}))
  .filter(x=>x.score>0).sort((a,b)=>b.score-a.score).slice(0,3).map(x=>x.g);
}
export function routeRequest(topic:string,description:string) {
 const t=topic.toLowerCase(), v=description.toLowerCase();
 if(/account support|billing|technical issue|support/.test(t)) return 'support';
 if(/website/.test(t)) return 'website';
 if(/setup|onboarding/.test(t)) return 'setup';
 if(/sales|partnership/.test(t)) return 'sales';
 if(/billing|invoice|login|password|error|bug|not working|existing customer|support/.test(v)) return 'support';
 if(/redesign|moderniz|upgrade.*website|website service/.test(v)) return 'website';
 if(/setup|set up|connect|onboard/.test(v)) return 'setup';
 if(/buy|purchase|pricing|demo|sales|plan|quote/.test(v)) return 'sales';
 return 'support';
}
