import React from 'react';

interface PageContainerProps {
  children: React.ReactNode;
  className?: string;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '7xl' | 'full';
}

export function PageContainer({
  children,
  className = '',
  maxWidth = '7xl',
}: PageContainerProps) {
  const maxClasses = {
    sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-lg', xl: 'max-w-xl',
    '2xl': 'max-w-2xl', '7xl': 'max-w-7xl', full: 'w-full',
  } as const;
  const maxClass = maxWidth === 'full' ? maxClasses.full : `${maxClasses[maxWidth]} mx-auto`;

  return (
    <div className={`w-full min-w-0 ${maxClass} px-4 sm:px-6 lg:px-8 py-6 space-y-12 page-transition ${className}`}>
      {children}
    </div>
  );
}
