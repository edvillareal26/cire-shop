import { Container } from "@/components/ui/container";
import { Page } from "@/components/ui/page";
import { Prose } from "@/components/ui/prose";
import { Skeleton } from "@/components/ui/skeleton";

interface RichTextPageProps {
  body: string;
  title: string;
}

export function RichTextPage({ body, title }: RichTextPageProps) {
  return (
    <Page>
      <Container className="max-w-4xl">
        <Prose className="max-w-none prose-ol:ps-12 prose-ul:ps-12 prose-li:ps-2 prose-h2:mb-2">
          <h1 data-aos="fade-up">{title}</h1>
          <div
            // oxlint-disable-next-line react/no-danger -- Page and policy bodies pass through sanitizeShopifyHtml when fetched.
            dangerouslySetInnerHTML={{ __html: body }}
            data-aos-children="fade-up"
          />
        </Prose>
      </Container>
    </Page>
  );
}

export function RichTextPageSkeleton() {
  return (
    <Page aria-busy="true">
      <Container className="max-w-4xl">
        <div className="grid gap-5">
          <Skeleton className="h-10 w-3/4" />
          <div className="grid gap-2.5">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
          </div>
        </div>
      </Container>
    </Page>
  );
}
