/** A page with only a short message and buttons: not found, crash, no answer */
export default function PageMessage({ title, text, children }) {
  return (
    <div role="alert" className="max-w-md mx-auto px-4 py-24 text-center">
      <h1 className="text-2xl font-bold text-[#261814] leading-tight" style={{ fontFamily: 'Plus Jakarta Sans' }}>
        {title}
      </h1>
      <p className="text-[15px] text-[#8d7168] mt-2">{text}</p>
      <div className="flex flex-wrap justify-center gap-3 mt-6">{children}</div>
    </div>
  )
}
