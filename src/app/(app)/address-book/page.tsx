import { AddressBookShell } from "@/components/address-book/address-book-shell";
import {
  type AddressBookContact,
  listVisibleContacts,
} from "@/lib/address-book";
import { getAuthSession } from "@/lib/auth/server";
import { getDb } from "@/lib/db/connection";
import { listTeamsForUser } from "@/lib/teams";

export default async function AddressBookPage() {
  let contacts: AddressBookContact[] = [];
  let hasTeammates = false;
  let initialState: "error" | undefined;

  try {
    const session = await getAuthSession();

    if (session) {
      const database = getDb();
      const [visibleContacts, teams] = await Promise.all([
        listVisibleContacts(session.user.id, {}, database),
        listTeamsForUser(session.user.id, database),
      ]);

      contacts = visibleContacts;
      hasTeammates = teams.length > 0;
    }
  } catch {
    initialState = "error";
  }

  return (
    <AddressBookShell
      contacts={contacts}
      hasTeammates={hasTeammates}
      initialState={initialState}
    />
  );
}
