import { AgendaPage } from "../../features/personal/Agenda";

export const metadata = { title: "Daily · Zenith" };
export default function Page() {
  return <AgendaPage daily={true} />;
}
