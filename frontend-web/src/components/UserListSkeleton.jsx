// Shown in the followers / following popup until the names are here
export default function UserListSkeleton() {
  return (
    <div role="status" aria-label="Loading" className="space-y-3 animate-pulse">
      {[1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-3 p-2">
          <div className="w-10 h-10 rounded-full bg-[#fff1ed]" />
          <div className="h-3 w-28 rounded-full bg-[#fff1ed]" />
        </div>
      ))}
    </div>
  )
}
