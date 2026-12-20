import { catalogGenerateMetadata, CatalogRoute, type CatalogRouteProps } from "@/lib/catalogRoute";

/** Reads `?page=` and the filters: rendered per request (the data behind it is cached). */
export const dynamic = "force-dynamic";

export const generateMetadata = catalogGenerateMetadata;

export default function CatalogSegmentsPage(props: CatalogRouteProps) {
  return CatalogRoute(props);
}
