# App Store listing: draft

Everything App Store Connect asks for, in the order it asks. Character
limits are Apple's; counts are checked.

## Name and subtitle

| Field | Text | Limit |
| --- | --- | --- |
| Name | **TeamUp: Campus Teammates** | 24 / 30 |
| Subtitle | **Find your class project team** | 28 / 30 |

Keep "UCI", "UC Irvine" and "Anteater" **out of the name, subtitle and
keywords**. Those are the university's marks. Using another party's marks
there is a common rejection (guidelines 4.1 and 5.2.1), and the policy pages
already say TeamUp isn't affiliated. The description can state plainly that
sign-in needs a UC Irvine email. That's a fact, not branding.

Plain "TeamUp" is almost certainly taken on the store, since names must be
unique. The suffix keeps it searchable and still reads as the app's name on
the home screen, where `appName` stays "TeamUp".

## Keywords (94 / 100)

```
group project,study group,hackathon,irvine,classmates,club,college,partner,collab,student,crew
```

Apple already indexes the name and subtitle, so "team", "teammates",
"campus", "class" and "project" would be wasted characters here.

## Promotional text (170 max, can change without review)

> Launching winter quarter at UC Irvine. Find people for your class project,
> hackathon or showcase, and build a team that isn't five copies of you.

(156)

## Description

> Every group project starts the same way: a roomful of strangers, and a
> week of awkward "so… what are you good at?"
>
> TeamUp is where UC Irvine students find teammates before that week. Make a
> profile with your major, your classes and what you're good at, and TeamUp
> shows you the people who'd round out a team, not the ones who are
> exactly like you.
>
> FIND
> • Browse students in your classes, your events, or all of campus
> • Ranked by how their skills complement yours, how much time they can
>   give, and how they like to work
> • Say yes. If they say yes too, it's a match and you can chat
>
> BUILD A TEAM
> • Open a team for a class, hackathon, club or side project, and name the
>   roles you need
> • Invite people, or let them ask to join. Nobody joins until both sides say
>   yes
> • Arrange your roster on the court, hand the team over, or wrap it up
>
> STAY IN TOUCH
> • One-on-one chats with your matches, and group chats with your teammates
> • Notifications for invites, requests and messages
> • Campus events and opportunities worth building a team for
>
> FOR EVERY MAJOR
> Dance showcases, engineering builds, lab write-ups, business pitches,
> film shoots: if it needs more than one person, it belongs here.
>
> SAFE BY DESIGN
> • Sign-in needs a code sent to your @uci.edu email
> • Report or block anyone from their profile or chat
> • No ads, no tracking, and we never sell your data
> • Delete your account any time from Settings
>
> TeamUp is an independent student project. It is not run by, affiliated
> with or endorsed by the University of California, Irvine.

## URLs

| Field | URL |
| --- | --- |
| Privacy policy | `https://teamup.college/legal/privacy.html` |
| Support | `https://teamup.college/legal/support.html` |
| Marketing (optional) | `https://teamup.college/join/` |

The old `teamup-delta.vercel.app` pages redirect here (`vercel.json`); its
`/api` still answers, for builds that shipped pointing at it.

## Category

- **Primary: Education.** It's where students looking for class help browse,
  and it's far less crowded than Social Networking.
- **Secondary: Social Networking.** That's honest about the chat.

## Age rating

Answer the questionnaire truthfully and let Apple compute the rating. The
answers that matter:

- **Messaging and chat: Yes.** Students message each other.
- **User-generated content: Yes.** Profiles, team names and group names.
- Everything else (violence, gambling, mature themes, web access): **None**.

Expect 13+ or higher. Don't try to answer your way down to 4+. A chat app
rated 4+ draws scrutiny and doesn't match the audience.

## App Privacy ("nutrition label")

**Tracking: No.** There are no ads, no third-party analytics and no
cross-app tracking.

Everything below is **Linked to the user** and used for **App
Functionality** only. Nothing is used for third-party advertising,
developer advertising, analytics or product personalization outside the
app.

| Apple's category | Data type | What it is in TeamUp |
| --- | --- | --- |
| Contact Info | Name | display name |
| Contact Info | Email Address | the @uci.edu sign-in address |
| User Content | Photos or Videos | optional profile photo |
| User Content | Emails or Text Messages | chat messages |
| User Content | Other User Content | bio, skills, classes, team and group names, reports |
| Identifiers | User ID | account id |
| Usage Data | Product Interaction | swipes, saves, last active, read marks |

On **App Functionality** vs **Product Personalization**: the matcher ranks
people using profile data. Apple's definition of personalization is about
what the developer shows *you* based on your behaviour, and ranking inside
the app's core feature is functionality. If App Review pushes back, adding
"Product Personalization" to User Content is the safe concession.

**Not collected:** location, contacts, health, financial info, browsing or
search history, diagnostics (there's no crash SDK; server logs don't count as
collection from the app), purchases, and advertising identifiers. The APNs
device token isn't a "Device ID" in Apple's sense, so it isn't declared
either.

## App Review information

**Sign-in:** the `APP_REVIEW_EMAIL` address and `APP_REVIEW_CODE` from
Vercel. Run `npm run review:seed -- --prod` right before submitting.

**Notes for the reviewer:**

> TeamUp is for UC Irvine students. Sign-in normally sends a one-time code
> to a @uci.edu address. The review account above uses a fixed code instead,
> and sees a sealed demo campus of six students: no real student can see or
> contact it.
>
> To sign in: enter the email, tap Send code, enter the code.
>
> Things to try: Find (swipe on people), Chat (a conversation with Maya, an
> invite card from Jordan, and a group chat), MyCourt (your own team, with a
> join request to answer). Report and block are in the ⋯ menu of any chat
> and on any profile. Settings has Delete account.
>
> Abusive content is filtered on send (slurs in chat; profanity in public
> names and bios), reports are emailed to the developer and acted on within
> 24 hours, and blocking someone hides them both ways immediately.

**Contact:** your name, phone and `support@teamup.college`.

## Screenshots

`app-store/screenshots/` holds 1290 × 2796 PNGs (the 6.9" display slot;
Apple scales them down for smaller iPhones). The order on the store:

1. Find: the ranked grid
2. A profile, showing what they bring
3. MyCourt: your team on the court
4. Chat: a match conversation
5. Home: events and opportunities

Captions go in the first two, since most people never scroll past them.
