# Google AI Studio Implementation Prompt
## Fix: Student-এর Officer Request অবশ্যই Admin Panel-এ পৌঁছাতে হবে

আমাদের existing AI Assistant project-এ একটি গুরুত্বপূর্ণ functional সমস্যা ঠিক করুন। Student User Dashboard থেকে AI-কে বললে, “আমাকে তোমাদের Officer-এর সঙ্গে কথা বলাও” বা “আমি Officer-এর সাহায্য চাই”, AI বর্তমানে শুধু বলে:

“ঠিক আছে, খুব শীঘ্রই একজন Officer আপনার সঙ্গে কথা বলবে।”

কিন্তু এই request বাস্তবে Admin Panel-এর Support Queue-তে পৌঁছায় না। ফলে Admin/Officer request দেখতে পান না এবং student-কে সাহায্য করতে পারেন না।

এটি শুধু prompt পরিবর্তন করে সমাধান করা যাবে না। AI response-এর সঙ্গে backend escalation event, durable support request এবং Admin Panel live queue যুক্ত করতে হবে।

## সর্বোচ্চ preservation rules

1. Existing AI chat, streaming response, Bengali-English support, voice chat, screenshot upload, red screenshot marking, authentication, guest session, conversation history, web search, company knowledge base, course data, software resources, ZIP support, existing Admin Panel এবং official contact information অপরিবর্তিত থাকবে।
2. Existing phone number, email address, address, company identity, contact person এবং course records পরিবর্তন করা যাবে না।
3. External website integration-এর জন্য কোনো personal password, student password, OTP, API key, payment credential বা login token ব্যবহার করা যাবে না।
4. এই feature conversation-specific হবে। একজন student Officer চাইলে শুধু ওই student-এর conversation human support queue-তে যাবে; অন্য student-এর AI চলতে থাকবে।
5. শুধু frontend-এ button বা prompt দেখিয়ে feature সম্পন্ন হয়েছে ধরে নেওয়া যাবে না। Backend-এ state, event এবং authorization বাধ্যতামূলক।

# ১. Officer request শনাক্ত করা

AI-কে এই ধরনের Bengali, Banglish ও English request শনাক্ত করতে হবে:

- “আমাকে Officer-এর সঙ্গে কথা বলাও।”
- “আমি human support চাই।”
- “তোমাদের একজন মানুষকে দাও।”
- “AI দিয়ে হচ্ছে না, Officer-এর সাহায্য চাই।”
- “কাউকে আমার সঙ্গে কথা বলতে বলো।”
- “I want to talk to an officer.”
- “Connect me to a human.”
- “Please ask support staff to contact me.”

Voice chat-এ একই intent শনাক্ত করতে হবে। Bengali বা Banglish উচ্চারণে ভুল হলেও context অনুযায়ী intent বোঝার চেষ্টা করতে হবে। Intent নিশ্চিত হলে automatic escalation শুরু হবে।

## ২. Structured escalation event তৈরি

AI যেন শুধু plain text reply না দেয়। Officer request শনাক্ত হলে response pipeline-এ একটি structured internal escalation action তৈরি করুন। উদাহরণ:

```json
{
  "type": "human_support_request",
  "conversationId": "conversation-id",
  "reason": "student_requested_officer",
  "priority": "normal",
  "status": "waiting_for_human",
  "createdAt": "ISO timestamp"
}
```

এই structured event student-এর chat-এ raw JSON হিসেবে দেখানো যাবে না। এটি backend-এ পাঠানো, validate করা, save করা এবং Admin Panel queue-তে দেখানোর জন্য ব্যবহার হবে।

AI model-এর plain text-এর মধ্যে লুকানো token-এর ওপর একমাত্র নির্ভর করবেন না। সম্ভব হলে existing server chat route-এ intent detection এবং backend escalation creation রাখুন। Model যদি structured signal দেয়, backend অবশ্যই সেটি validate করবে। Invalid বা missing model signal থাকলেও explicit student request-এর জন্য backend fallback intent detection থাকতে হবে।

## ৩. Durable support request record

Officer request পাওয়ার সঙ্গে সঙ্গে database-এ durable support request তৈরি করুন। Existing database schema ভেঙে ফেলবেন না; backward-compatible migration ব্যবহার করুন। Record-এ অন্তত রাখুন:

- supportRequestId
- conversationId
- student owner/user বা safe guest identifier
- request type
- reason
- priority
- status
- lastStudentMessageId
- createdAt
- updatedAt
- assignedOfficerId, যদি assigned থাকে
- notification status
- resolvedAt, যদি resolved হয়

Possible status:

- `NEW`
- `WAITING_FOR_HUMAN`
- `ASSIGNED`
- `IN_PROGRESS`
- `WAITING_FOR_STUDENT`
- `RESOLVED`
- `CANCELLED`

একই conversation-এর জন্য একই সময়ে duplicate open support request তৈরি করবেন না। Student আবার Officer চাইলে existing open request-এর `updatedAt`, unread count বা priority update করুন। Duplicate row তৈরি করবেন না।

## ৪. Conversation state সঙ্গে সঙ্গে পরিবর্তন

Officer request successfully save হওয়ার সঙ্গে সঙ্গে সংশ্লিষ্ট conversation-এর support state:

`AI_ACTIVE` → `WAITING_FOR_HUMAN`

এবং backend নতুন automatic AI response block করবে। Admin/Officer reply শুরু করলে:

`WAITING_FOR_HUMAN` → `HUMAN_ACTIVE`

Officer support শেষ করলে:

`HUMAN_ACTIVE` → `RESOLVED` অথবা `AI_RESUMED`

Student request save করার আগে AI-কে “Officer শীঘ্রই কথা বলবে” বলা যাবে না। আগে backend support request create ও queue confirmation সফল হতে হবে। Backend failure হলে AI যেন মিথ্যা confirmation না দেয়।

## ৫. Student-এর সঠিক confirmation

Escalation সফলভাবে database-এ save এবং Admin Queue-তে publish হওয়ার পর student-কে দেখান:

“আপনার Officer-এর অনুরোধটি আমাদের Student Support Queue-তে পাঠানো হয়েছে। একজন authorized Support Officer আপনার conversation দেখে আপনাকে reply করবেন। অনুগ্রহ করে কিছুক্ষণ অপেক্ষা করুন।”

বাংলা voice response হলে সংক্ষিপ্ত spoken confirmation দিন। Raw event, supportRequestId, internal status বা technical error voice-এ পড়ে শোনাবেন না।

যদি request save ব্যর্থ হয়:

“দুঃখিত, এই মুহূর্তে Officer request পাঠানো যাচ্ছে না। অনুগ্রহ করে আবার চেষ্টা করুন।”

“শীঘ্রই Officer কথা বলবে” বলা যাবে না, যদি request সত্যিই queue-তে না পৌঁছায়।

## ৬. Admin Panel Support Queue

Admin Panel-এ একটি clearly visible section রাখুন:

**Student Support Queue**

প্রতিটি নতুন Officer request সেখানে দেখাতে হবে:

- New badge বা unread count
- Student name অথবা safe guest identifier
- Conversation title
- Student-এর Officer request-এর exact summary
- Last message
- Request reason: Student requested Officer
- Priority
- Created time এবং waiting duration
- Screenshot/attachment indicator
- Voice request indicator
- Current status
- Assigned officer

Top summary দেখান:

```text
New Support Requests: 3
Waiting for Human: 2
In Progress: 1
```

Admin Panel খুললেই নতুন request চোখে পড়তে হবে। শুধু database-এ record রাখলেই হবে না; frontend queue-তে fetch এবং render করতে হবে।

## ৭. Real-time বা near-real-time delivery

Student Officer request করার পর Admin Panel-এ request যত দ্রুত সম্ভব দেখান। Existing SSE, WebSocket, polling বা live update architecture থাকলে সেটি ব্যবহার করুন। নতুন unnecessary dependency যোগ করবেন না।

যদি real-time connection না থাকে, Admin Panel-এর support queue polling বা refresh ব্যবস্থা রাখুন। কিন্তু browser refresh না করা পর্যন্ত request লুকিয়ে রাখা যাবে না।

Admin Panel-এ দেখান:

- New request আসার সঙ্গে unread count update
- Toast বা subtle notification
- Queue list update
- Current open conversation update

একই request-এর জন্য প্রতিটি message-এ আলাদা notification পাঠাবেন না। এক conversation-এর request group করুন।

## ৮. Admin-এর handling workflow

Admin নতুন request খুললে conversation detail-এ দেখবেন:

- Student-এর Officer request
- Full conversation history
- AI-এর previous responses
- Student-এর screenshot
- Red screenshot markers
- AI summary
- Suggested reply
- Support status
- Assigned officers

Admin-এর জন্য মূল action রাখুন:

- `Take Request`
- `Send Suggested Reply`
- `Write Reply`
- `Assign Officer`
- `Mark Waiting for Student`
- `Resolve`
- `Resume AI`, যদি authorized হন

Admin বা Officer নিজে reply send করলে backend conversation state `HUMAN_ACTIVE` করবে এবং AI automatic reply বন্ধ রাখবে। শুধু frontend button hide করে AI pause করবেন না।

## ৯. Officer reply student-এর কাছে পৌঁছানো

Admin Panel থেকে Officer reply পাঠালে:

1. Reply database-এ conversation history-তে save হবে।
2. Student User Dashboard-এ message live বা next refresh-এ দেখা যাবে।
3. Message-এ human support label থাকবে।
4. Student notification পাবে, যদি existing notification mechanism থাকে।
5. Reply AI-generated হিসেবে দেখানো যাবে না।
6. Internal note বা admin-only discussion student-এর কাছে যাবে না।

Student-facing label:

**Official Student Support Team**

অথবা authorized officer-এর approved name ও designation।

## ১০. Admin Panel থেকে লিখে ও কথা বলে reply

Admin/Officer যেন Admin Panel থেকেই:

- Text reply লিখতে পারেন;
- Suggested reply edit করে পাঠাতে পারেন;
- Voice input ব্যবহার করে reply draft তৈরি করতে পারেন, যদি existing voice capability থাকে;
- Final Send-এর আগে preview দেখতে পারেন;
- Student-এর screenshot দেখতে পারেন;
- Follow-up screenshot চাইতে পারেন।

Admin-এর voice input সরাসরি student-এর কাছে না পাঠিয়ে আগে transcript/draft preview দেখান। Officer explicit Send চাপার পরই student-facing message হিসেবে পাঠান।

## ১১. Multiple officer support

আগের multiple-officer logic বজায় রাখুন। একজন Lead Officer এবং একাধিক Supporting Officer একই request handle করতে পারবেন। Officer request Admin Queue-তে পৌঁছানোর পর authorized admin:

- Lead Officer assign করতে পারবেন;
- Supporting Officer যোগ করতে পারবেন;
- Internal note যোগ করতে পারবেন;
- Suggested reply review করতে পারবেন;
- Duplicate/conflicting reply প্রতিরোধ করতে পারবেন।

একই conversation-এ একাধিক open support request বা conflicting lead assignment তৈরি করবেন না।

## ১২. Failure-safe behavior

যদি database save, queue publish, notification বা live update ব্যর্থ হয়:

- Student-কে success confirmation দেবেন না;
- Admin retry option রাখুন;
- Duplicate support request তৈরি করবেন না;
- Failureটি সহজ admin-facing ভাষায় দেখান;
- Technical stack trace, secret বা raw provider error দেখাবেন না;
- Durable request save হওয়ার পর notification retry করা যাবে।

Recommended order:

1. Validate intent and authorization.
2. Create or update durable support request.
3. Change conversation state.
4. Publish/update Admin Support Queue.
5. Send student confirmation.

## ১৩. Audit log

এই event-এর audit log রাখুন:

- Student Officer request করেছে
- AI বা backend intent শনাক্ত করেছে
- Support request তৈরি/updated হয়েছে
- Queue-তে publish হয়েছে
- কে request খুলেছে
- কে assign হয়েছে
- কে reply পাঠিয়েছে
- AI pause/resume হয়েছে
- Request resolved হয়েছে

Audit log-এ password, OTP, API key, payment credential, raw invitation secret বা login token রাখা যাবে না।

## ১৪. Identity ও contact preservation

AI Officer request handle করার সময় organization-এর existing identity ও contact information ব্যবহার করবে। Existing phone number, email address, address, company name, contact person বা course data নতুন করে বানানো বা পরিবর্তন করা যাবে না।

Officer request-এর জন্য কোনো নতুন personal contact number বা email invent করা যাবে না। যদি student official contact চায়, existing verified company contact data-ই ব্যবহার করতে হবে।

## ১৫. Required test scenarios

Implementation শেষ হলে এই scenario-গুলো পরীক্ষা করুন:

1. Student text chat-এ বলে: “আমাকে Officer-এর সঙ্গে কথা বলাও।”
2. AI confirmation দেওয়ার আগে database support request তৈরি হয়েছে কিনা যাচাই করুন।
3. Admin Panel-এর Student Support Queue-তে নতুন unread item দেখা যাচ্ছে কিনা যাচাই করুন।
4. Student confirmation শুধু successful queue creation-এর পরে এসেছে কিনা দেখুন।
5. Student-এর একই request পুনরায় পাঠালে duplicate queue item তৈরি হচ্ছে না কিনা দেখুন।
6. Admin request খুলে student-এর full conversation দেখতে পারছেন কিনা দেখুন।
7. Admin reply পাঠালে student User Dashboard-এ reply দেখা যাচ্ছে কিনা দেখুন।
8. Officer reply-এর label human support হিসেবে দেখা যাচ্ছে কিনা দেখুন।
9. Human mode-এ AI automatic reply দিচ্ছে না কিনা দেখুন।
10. অন্য student-এর AI স্বাভাবিকভাবে চলমান কিনা দেখুন।
11. Voice chat-এ student Officer চাইলে একই queue event তৈরি হচ্ছে কিনা দেখুন।
12. Screenshot, red marker, authentication, course data, contact information এবং existing features অপরিবর্তিত আছে কিনা audit করুন।
13. TypeScript, lint এবং production build চালান।

## Final acceptance rule

AI শুধু “একজন Officer খুব শীঘ্রই কথা বলবে” বললেই feature সম্পূর্ণ হবে না। Feature তখনই complete হিসেবে গণ্য হবে যখন student-এর explicit Officer request বাস্তবে backend-এ durable support request হিসেবে তৈরি হবে, conversation AI pause/human support state-এ যাবে, এবং Admin Panel-এর Student Support Queue-তে authorized adminদের কাছে দৃশ্যমান হবে। Admin reply পাঠালে সেই reply student-এর User Dashboard-এ পৌঁছাতে হবে।
