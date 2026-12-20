import { catalogGenerateMetadata, CatalogRoute, type CatalogRouteProps } from "@/lib/catalogRoute";

export const generateMetadata = catalogGenerateMetadata;

export default function CatalogSegmentsPage(props: CatalogRouteProps) {
  return CatalogRoute(props);
}
