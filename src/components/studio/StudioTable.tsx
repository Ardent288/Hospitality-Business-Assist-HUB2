import React from 'react';

export const StudioTable: React.FC<React.TableHTMLAttributes<HTMLTableElement>> = ({
  className = '',
  children,
  ...rest
}) => (
  <div className="w-full overflow-x-auto">
    <table
      className={`w-full border-collapse text-left text-xs text-studio-ink ${className}`}
      {...rest}
    >
      {children}
    </table>
  </div>
);

export const StudioThead: React.FC<React.HTMLAttributes<HTMLTableSectionElement>> = ({
  className = '',
  children,
  ...rest
}) => (
  <thead
    className={`bg-studio-muted/80 border-b border-studio-border text-[11px] font-semibold text-studio-ink-muted ${className}`}
    {...rest}
  >
    {children}
  </thead>
);

export const StudioTh: React.FC<React.ThHTMLAttributes<HTMLTableCellElement>> = ({
  className = '',
  children,
  ...rest
}) => (
  <th className={`px-3.5 py-2.5 font-semibold whitespace-nowrap ${className}`} {...rest}>
    {children}
  </th>
);

export const StudioTr: React.FC<
  React.HTMLAttributes<HTMLTableRowElement> & { selected?: boolean }
> = ({ selected = false, className = '', children, ...rest }) => (
  <tr
    className={`border-b border-studio-border last:border-b-0 transition-colors ${
      selected
        ? 'bg-studio-accent-tint'
        : 'hover:bg-studio-surface-hover'
    } ${className}`}
    {...rest}
  >
    {children}
  </tr>
);

export const StudioTd: React.FC<React.TdHTMLAttributes<HTMLTableCellElement>> = ({
  className = '',
  children,
  ...rest
}) => (
  <td className={`px-3.5 py-2.5 align-middle ${className}`} {...rest}>
    {children}
  </td>
);
