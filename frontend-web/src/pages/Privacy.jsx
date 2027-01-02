import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

const SECTIONS = [
  { title: 'About ReciLink', text: ['ReciLink is a final-year project of two Software Engineering students at Universiti Malaya. It recommends recipes, and it is not a business.'] },
  { title: 'What we save', list: [
    'Your username, your email address, and your password in a hashed form that we cannot read.',
    'What you add yourself: recipes, photos, videos, comments, your bio, your diet and the ingredients you have.',
    'What you save and like, and who you follow. ReciLink needs this to recommend recipes to you.',
  ] },
  { title: 'Sign in with Google', text: ['If you use Google, we get your name, your email address and an ID of your Google account. We use them only to log you in. We never see your Google password, and we cannot read your mail, files or contacts.'] },
  { title: 'Who can see it', text: [
    'Other users can see your username, photo, bio, recipes, comments and followers. When they are logged in, they can also see what you saved and liked. They cannot see your email address or your diet.',
    'We do not sell your data and we show no ads. In our project report we only use numbers and answers without names.',
  ] },
  { title: 'Where it is', text: ['The data is stored with the services that run the app: Supabase, Neo4j Aura, Cloudinary, Render and Vercel.'] },
  { title: 'Delete your data', text: ['You can delete your recipes in the app, and disconnect Google in Settings. To delete your whole account, ask the person who invited you, or write to us on GitHub.'], github: true },
  { id: 'terms', title: 'Terms', list: [
    'ReciLink is a student project for learning and testing. It can have mistakes, and it can be offline.',
    'Only post recipes and photos that you may share, and be kind to other people.',
    'The diet filter looks at ingredient names only. It does not check brands or certificates. If you have an allergy or need Halal food, always check the product yourself.',
  ] },
]

export default function Privacy() {
  const { hash } = useLocation()

  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [hash])

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-8">
        <h1 className="text-2xl font-extrabold text-[#261814]" style={{ fontFamily: 'Plus Jakarta Sans' }}>Privacy and terms</h1>
        <p className="text-sm text-[#8d7168] mt-2">Last change: 3 January 2027</p>
        {SECTIONS.map((s) => (
          <section key={s.title} id={s.id} className="mt-8 scroll-mt-6">
            <h2 className="text-base font-bold text-[#261814]">{s.title}</h2>
            {s.text?.map((t) => <p key={t} className="text-sm leading-relaxed text-[#594139] mt-2">{t}</p>)}
            {s.list && (
              <ul className="list-disc pl-5 mt-2 space-y-1.5 text-sm leading-relaxed text-[#594139]">
                {s.list.map((t) => <li key={t}>{t}</li>)}
              </ul>
            )}
            {s.github && (
              <a href="https://github.com/shahiraziz03/recilink-app/issues" target="_blank" rel="noopener noreferrer" className="inline-block mt-2 text-sm font-semibold text-[#C2410C] hover:underline">
                ReciLink on GitHub
              </a>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
