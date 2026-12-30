import { categoryStyle } from './categoryStyle'

export function CategoryIcon({ category }: { category: string }) {
  const icon = categoryStyle(category)?.icon
  if (!icon) return <span className="initial">{Array.from(category)[0]?.toUpperCase()}</span>
  return (
    <svg className="icon" viewBox="0 0 24 24">
      <path d={icon} />
    </svg>
  )
}

/** The category's compartment, small. An entry without a category gets an empty one. */
export function CategoryTile({ category }: { category: string | null }) {
  if (category === null) return <span className="tile vacant" aria-hidden="true" />
  return (
    <span className="tile" aria-hidden="true" data-category={category} style={categoryStyle(category)?.colors}>
      <CategoryIcon category={category} />
    </span>
  )
}
