# Google AI Studio Addendum
## Admin/Officer Invitation and Role-Based Onboarding

আমাদের existing AI Assistant website project-এ authorized Admin ও Support Officer যুক্ত করার জন্য একটি secure invitation workflow যুক্ত করুন। এটি existing Admin Panel, authentication, AI chat, voice chat, screenshot support, AI escalation, multiple-officer collaboration, course data, official contact information এবং security logic-এর ওপর additive feature হবে। কোনো existing feature বা data বাদ, replace বা overwrite করা যাবে না।

## ১. Admin Panel-এ নতুন member যোগ করার form

শুধু Super Admin অথবা অনুমোদিত administrator নতুন Admin/Officer invitation পাঠাতে পারবেন। Admin Panel-এ একটি screen বা modal রাখুন:

**Add Admin / Add Support Officer**

Form-এ অবশ্যই থাকবে:

- Full Name
- Official Email Address
- পদবী / Designation
- Role
- Optional Department বা Support Area
- Optional short note
- Invitation expiry setting, যদি Super Admin configure করতে চান

পদবী ও role আলাদা field হবে। উদাহরণ:

- পদবী: Student Support Officer
- Role: Support Officer

অন্য উদাহরণ:

- পদবী: Senior Admin Officer
- Role: Admin

Form submit করার আগে email format validation এবং duplicate active account/invitation check করুন। Existing user-এর account থাকলে duplicate account তৈরি করবেন না; পরিবর্তে existing account-এ role পরিবর্তন বা নতুন role request-এর controlled workflow দিন।

## ২. Available role

প্রাথমিকভাবে এই role-গুলো রাখা যেতে পারে:

### Super Admin

সব admin member যোগ, edit, deactivate ও role manage করতে পারবেন। সব conversation, support queue, audit log, AI pause/resume এবং system setting access করতে পারবেন।

### Admin

অনুমোদিত admin functions, support queue, officer assignment এবং human support handle করতে পারবেন—Super Admin-এর permission অনুযায়ী।

### Support Officer

Assigned student conversation দেখতে, internal note যোগ করতে, suggested reply review করতে এবং approved human reply পাঠাতে পারবেন।

### Supervisor/Viewer

অনুমোদিত conversation view করতে পারবেন; reply, assignment বা system setting পরিবর্তন করতে পারবেন না, যদি না আলাদা permission দেওয়া থাকে।

Role ও permission backend-এ enforce করতে হবে। শুধু frontend button hide করে access control করা যাবে না।

## ৩. Invitation পাঠানোর workflow

Admin form submit করলে:

1. নতুন member-এর জন্য একটি pending invitation record তৈরি করুন।
2. Name, email, designation, role, invitedBy, createdAt, expiresAt এবং invitation status সংরক্ষণ করুন।
3. Invitation status হবে `PENDING`।
4. ওই official email address-এ একটি invitation email পাঠান।
5. Email-এ secure invitation link দিন।
6. Invitation link one-time এবং limited-time হবে।
7. Invite accept না করা পর্যন্ত নতুন member Admin Panel access পাবে না।
8. Invitation resend, cancel এবং expire করার option Super Admin/authorized Admin-এর জন্য রাখুন।

Invitation email-এর ভাষা পরিষ্কার হবে:

**Subject:** You have been invited to join the Student Support Admin Panel

Email body-তে থাকবে:

- Organization/product name
- Invited person-এর নাম
- নির্ধারিত পদবী
- নির্ধারিত role
- কে invitation পাঠিয়েছেন
- Invite accept করার button/link
- Link-এর expiry time
- নিরাপত্তা সতর্কতা: এই invitation link অন্য কারও সঙ্গে share না করতে বলা
- Organization-এর official contact details শুধু existing approved data থেকে ব্যবহার করা যাবে; নতুন বা অনুমান করা contact data দেওয়া যাবে না

## ৪. Secure invitation link

Invitation link নিরাপদভাবে তৈরি করতে হবে:

- Cryptographically random, high-entropy, one-time invitation secret ব্যবহার করুন।
- Raw invitation secret database-এ plaintext হিসেবে সংরক্ষণ করবেন না; hash করে সংরক্ষণ করুন।
- Email link-এ থাকা raw secret server-side verify করে hashed record-এর সঙ্গে মিলিয়ে দেখুন।
- Invitation-এর expiration time রাখুন; default হিসেবে 24–72 ঘণ্টার configurable সময় ব্যবহার করা যেতে পারে।
- Accept করার পর token সঙ্গে সঙ্গে invalidate করুন।
- একই invitation link দ্বিতীয়বার ব্যবহার করা যাবে না।
- Cancel, expire বা accept হলে link invalid হবে।
- Invitation token কোনো chat message, student conversation, audit note, frontend local storage বা public log-এ সংরক্ষণ করবেন না।
- Password, OTP, API key, payment credential বা external website login token এই workflow-এর অংশ হবে না।

এখানে ব্যবহৃত one-time invitation secret শুধুমাত্র নতুন Admin/Officer account onboarding-এর জন্য। এটিকে external website integration-এর login token বা student access token হিসেবে ব্যবহার করা যাবে না।

## ৫. Invite accept screen

Invite link খুললে একটি পরিষ্কার acceptance screen দেখান:

- Invited name
- Invited email, read-only
- Designation
- Assigned role
- Organization/product name
- Accept Invitation button
- Set Password form
- Confirm Password form
- Terms বা support policy acknowledgement, যদি প্রয়োজন হয়

Accept করার আগে email ও role-এর তথ্য দেখান, যাতে ভুল invitation হলে recipient বুঝতে পারেন। Email address edit করার সুযোগ দেবেন না; ভুল হলে invitation cancel করে নতুন invitation পাঠাতে হবে।

New password-এর ক্ষেত্রে existing password policy অনুসরণ করুন। Password securely hash করে সংরক্ষণ করুন। Password কখনো email, audit log, chat message বা Admin Panel list-এ দেখাবেন না।

Invite accept সফল হলে:

1. Pending invitation-এর status `ACCEPTED` করুন।
2. User account তৈরি বা activate করুন।
3. Name, email, designation এবং assigned role সংরক্ষণ করুন।
4. `acceptedAt` ও `acceptedBy`/user reference সংরক্ষণ করুন।
5. Invitation secret invalid করুন।
6. New member-কে login screen বা Admin Panel-এ redirect করুন।
7. User-এর access শুধু assigned role ও permission অনুযায়ী দিন।

## ৬. Invitation status ও Admin management

Admin Panel-এ invitation/member list রাখুন। প্রতিটি record-এ দেখাতে পারেন:

- Name
- Email
- Designation
- Role
- Status
- Invited by
- Invitation sent time
- Expiry time
- Accepted time
- Last active time

Supported invitation/member statuses:

- `PENDING`
- `ACCEPTED`
- `EXPIRED`
- `CANCELLED`
- `RESEND_REQUIRED`
- `DEACTIVATED`

Action:

- Resend Invitation
- Cancel Invitation
- Change Role
- Edit Designation
- Deactivate Member
- Reactivate Member, যদি policy অনুযায়ী অনুমোদিত হয়
- View Activity/Audit Log

Accepted active member-এর email দিয়ে নতুন pending invitation তৈরি করার আগে confirmation এবং duplicate check দিন।

## ৭. Invite resend ও cancel

Pending invitation-এর ক্ষেত্রে authorized admin:

- নতুন expiry সহ invitation resend করতে পারবেন;
- পুরোনো invitation secret invalidate করতে পারবেন;
- invitation cancel করতে পারবেন।

একাধিক active invitation একই email-এর জন্য রাখতে দেবেন না, যদি না Super Admin explicit override করেন। Resend করলে আগের link invalid হবে এবং নতুন link কাজ করবে।

## ৮. Email delivery failure

Email পাঠানো ব্যর্থ হলে:

- invitation-কে accepted দেখাবেন না;
- status `RESEND_REQUIRED` বা delivery-failed state রাখুন;
- Admin-কে সহজ ভাষায় failure জানান;
- raw SMTP/API secret বা technical stack trace দেখাবেন না;
- resend option দিন;
- duplicate account তৈরি করবেন না।

Email delivery provider-এর secret browser-side code-এ পাঠাবেন না।

## ৯. Designation বনাম role

Admin Panel-এ designation এবং permission role আলাদা রাখুন। উদাহরণ:

- Full Name: Rahim Ahmed
- Designation: Student Support Officer
- Role: Support Officer

Student-facing message-এ approved display name ও designation ব্যবহার করা যাবে, যেমন:

**Rahim Ahmed — Student Support Officer**

তবে internal role name, permission code, invitation secret বা audit metadata student-এর কাছে দেখাবেন না।

## ১০. Multiple officer collaboration-এর সঙ্গে সমন্বয়

Invitation accept করা active Support Officer-দের Admin Support Queue-তে permission অনুযায়ী যুক্ত করা যাবে। একই student conversation-এ Lead Officer ও Supporting Officer assignment workflow আগের মতো থাকবে।

কোনো pending, expired, cancelled বা deactivated member-কে নতুন conversation assign করা যাবে না। Existing conversation-এ deactivated officer-এর historical messages, notes, assignment history ও audit log সংরক্ষিত থাকবে।

একাধিক officer একই conversation-এ কাজ করলেও duplicate/conflicting final reply প্রতিরোধের existing collaborative support rules বজায় রাখুন।

## ১১. Audit log

Invitation এবং member management-এর জন্য audit log রাখুন:

- কে invitation তৈরি করেছে
- কাকে invitation পাঠানো হয়েছে
- কোন email address ব্যবহার করা হয়েছে
- কোন designation ও role দেওয়া হয়েছে
- invitation resend/cancel হয়েছে কিনা
- invite accept হয়েছে কিনা
- role পরিবর্তন হয়েছে কিনা
- member activate/deactivate হয়েছে কিনা
- কে কোন action করেছে
- timestamp

Audit log-এ কখনো রাখবেন না:

- password
- raw invitation secret
- OTP
- API key
- login token
- payment credential
- private email content-এর অপ্রয়োজনীয় sensitive অংশ

## ১২. Security requirements

- Invitation endpoint শুধুমাত্র authorized Admin/Super Admin ব্যবহার করতে পারবে।
- Rate limit রাখুন, যাতে invitation spam না হয়।
- Email enumeration কমানোর জন্য public endpoint-এ অতিরিক্ত account information প্রকাশ করবেন না।
- Invitation acceptance-এর পর session নিরাপদভাবে তৈরি করুন এবং existing authentication/cookie policy অনুসরণ করুন।
- CSRF, open redirect, replay এবং token leakage প্রতিরোধ করুন।
- Invite link গ্রহণের পরে user-কে approved Admin Panel origin-এ redirect করুন; untrusted external URL ব্যবহার করবেন না।
- Member deactivated হলে নতুন login এবং active admin session policy অনুযায়ী block বা revoke করুন।
- Normal student user কখনো invitation management বা Admin Panel access পাবে না।

## ১৩. Existing data ও feature preservation

এই feature যুক্ত করার সময় কোনোভাবেই পরিবর্তন করবেন না:

- Existing AI chat ও streaming
- Voice chat
- Screenshot upload ও red marking
- AI escalation ও Simple Support Desk
- Multiple-officer collaboration
- Existing authentication ও guest session
- Conversation history
- Company knowledge base
- Course records
- Software resources ও ZIP inspection
- Web search
- Official phone number
- Official email address
- Official address
- Company identity, contact person ও product name

Existing admin account থাকলে migration-safeভাবে preserve করুন। Existing Super Admin-এর access নষ্ট করবেন না। Existing user data overwrite করবেন না।

## ১৪. Final expected behavior

Super Admin Admin Panel খুলে `Add Admin/Officer` চাপবেন। তিনি নতুন member-এর Full Name, Official Email, Designation এবং Role দেবেন। System pending invitation তৈরি করে email-এ one-time secure invitation link পাঠাবে। Invite recipient link খুলে নিজের নাম, email, designation ও role যাচাই করবেন, password set করবেন এবং invitation accept করবেন। Accept করার পর তিনি assigned role অনুযায়ী Admin Panel access পাবেন। Pending invite accept না করা পর্যন্ত কোনো access থাকবে না। Super Admin চাইলে invite resend বা cancel করতে পারবেন।

শেষে TypeScript/lint/build check চালান এবং report দিন:

- Invitation/member schema বা fields কী যোগ হয়েছে
- কোন role ও permission যুক্ত হয়েছে
- Email invitation ও expiry workflow কীভাবে কাজ করে
- One-time invitation secret কীভাবে নিরাপদ রাখা হয়েছে
- Existing Admin account ও authentication কীভাবে preserve করা হয়েছে
- Multiple-officer collaboration-এর সঙ্গে কীভাবে integrate হয়েছে
- Existing official contact ও course data অপরিবর্তিত আছে কিনা
- Validation result
