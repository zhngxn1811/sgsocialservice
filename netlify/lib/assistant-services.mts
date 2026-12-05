import directory from "../../public/services.json" with { type: "json" };

export { directory };

export const serviceCategories = directory.categories.map(category => `${category.id}: ${category.label}`).join("\n");

export function serviceLine(service: typeof directory.services[number]) {
  return [
    `${service.name} (${service.org})`, `categories: ${service.cats.join(", ")}`, ...(service.desc ? [service.desc] : []),
    `phone: ${service.phone || "n/a"}`, ...(service.h24 ? ["24h"] : []),
    ...(service.other ? [`contact: ${service.other}`] : []),
    ...(service.tags?.length ? [`tags: ${service.tags.join(", ")}`] : []),
    ...(service.address ? [`address: ${service.address}`] : []),
    ...(service.mapsUrl ? [`map: ${service.mapsUrl}`] : []),
    `website: ${service.web || "n/a"}`, ...(service.links || []).map(link => `${link.label}: ${link.url}`),
  ].join(" | ");
}
