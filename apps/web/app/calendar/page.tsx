import { AgendaPage } from "../../features/personal/Agenda";

export const metadata = { title: "Calendar · Zenith" };
export default function Page() {
  return <AgendaPage daily={false} />;
}
