import { useState } from 'react';
import { Collapsible } from '@/components/collapsible';
import { FormField } from '@/components/form-field';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { type PastedServer, readPastedConfig } from '@/servers/pasted-config';

/** What the paste box is given. */
export interface PasteServerConfigProps {
  /** Told the server picked from the paste, to fill the dialog's fields with. */
  onFill: (server: PastedServer) => void;
}

/** What a paste shows as an example. */
const PLACEHOLDER =
  '{\n  "mcpServers": {\n    "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"] }\n  }\n}';

/**
 * Where a pasted server is reached, for the list a paste of several offers.
 *
 * @param server - One server from the paste.
 * @returns Its URL, or its command and arguments on one line.
 */
function addressOf(server: PastedServer): string {
  if (server.kind === 'url') {
    return server.url;
  }
  return [server.command, ...server.argsText.split('\n')].join(' ').trim();
}

/**
 * A box to paste an MCP config into (Claude Desktop's, Claude Code's or VS Code's), which fills the server dialog's
 * fields from it. A paste of several servers lists them, for the person to pick one.
 *
 * @param props - What to do with the server picked.
 * @returns The paste box, folded until opened.
 */
export function PasteServerConfig({ onFill }: PasteServerConfigProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [choices, setChoices] = useState<PastedServer[]>([]);

  const fill = (server: PastedServer) => {
    onFill(server);
    setOpen(false);
    setText('');
    setChoices([]);
  };
  const read = () => {
    const result = readPastedConfig(text);
    if ('error' in result) {
      setError(result.error);
      setChoices([]);
      return;
    }
    setError(null);
    const [only, ...others] = result.servers;
    if (only !== undefined && others.length === 0) {
      fill(only);
      return;
    }
    setChoices(result.servers);
  };

  return (
    <Collapsible
      title="Paste a config"
      description="Fill this in from an mcpServers or servers entry, as Claude Desktop, Claude Code or VS Code write one."
      open={open}
      onOpenChange={setOpen}
      contentSlot={
        <div className="flex flex-col gap-3">
          <FormField
            label="Config"
            description="JSON. Its headers or environment go into the rows below, and are sealed when saved."
            error={error}
            controlSlot={
              <Textarea
                value={text}
                onChangeText={(value) => {
                  setText(value);
                  setError(null);
                  setChoices([]);
                }}
                rows={6}
                className="font-mono"
                placeholder={PLACEHOLDER}
              />
            }
          />
          <div>
            <Button variant="outline" onClick={read} disabled={text.trim() === ''} content="Fill in from config" />
          </div>
          {choices.length > 0 ? (
            <List
              label="Servers in the config"
              contentSlot={choices.map((server) => (
                <ListItem
                  key={server.name}
                  title={server.name}
                  titleClassName="font-mono"
                  description={addressOf(server)}
                  actionSlot={
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => fill(server)}
                      aria-label={`Use ${server.name}`}
                      content="Use"
                    />
                  }
                />
              ))}
            />
          ) : null}
        </div>
      }
    />
  );
}
